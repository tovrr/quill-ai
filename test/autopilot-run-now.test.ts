import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getAutopilotWorkflowById: vi.fn(),
  createAutopilotRun: vi.fn(),
  updateAutopilotWorkflowByUserId: vi.fn(),
  getRecentAutopilotRunsByUserId: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  generateText: vi.fn(),
  checkTokenBudget: vi.fn(),
  reserveDollarBudget: vi.fn(),
  recordModelUsage: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  getAutopilotWorkflowById: mocks.getAutopilotWorkflowById,
  createAutopilotRun: mocks.createAutopilotRun,
  updateAutopilotWorkflowByUserId: mocks.updateAutopilotWorkflowByUserId,
  getRecentAutopilotRunsByUserId: mocks.getRecentAutopilotRunsByUserId,
  createChat: mocks.createChat,
  saveMessage: mocks.saveMessage,
}));
// The runner is the real one; only what it calls outside is faked.
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: mocks.generateText,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, provider: "google", modelId: "fake-model" }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({ checkTokenBudget: mocks.checkTokenBudget }));
vi.mock("@/lib/chat/budget-reservations", () => ({
  reserveDollarBudget: mocks.reserveDollarBudget,
  releaseBudget: vi.fn(),
  estimateCallCostUsd: () => 0.001,
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: false }) }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
// The tool policy loads the registry; its tool modules are never called here.
vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { POST } from "@/app/api/autopilot/workflows/[workflowId]/run/route";
import { GET as listRuns } from "@/app/api/autopilot/runs/route";
import * as runSlot from "@/lib/autopilot/run-slot";
import { NO_TOOLS_POLICY_HASH } from "@/lib/autopilot/tool-policy";
import { RUN_IN_PROGRESS_MESSAGE, RUN_NOT_RECORDED_MESSAGE, RUN_UNAVAILABLE_MESSAGE, runNowToast } from "@/lib/autopilot/run-now";
import { AUTOPILOT_MIGRATION_FILE } from "@/lib/autopilot/schema-guard";
import { missingColumnError, postgresError } from "./helpers/db-errors";

const OWNER = "owner-1";
const STALE_HASH = "approved-under-an-older-policy";

const runNow = () =>
  POST(new Request("http://localhost/api/autopilot/workflows/wf-1/run", { method: "POST" }), {
    params: Promise.resolve({ workflowId: "wf-1" }),
  });

const workflow = (overrides: Record<string, unknown> = {}) => ({
  id: "wf-1",
  userId: OWNER,
  name: "Digest",
  prompt: "Summarize the news",
  cronExpression: "0 9 * * *",
  timezone: "UTC",
  status: "active",
  mode: "active",
  policyHash: NO_TOOLS_POLICY_HASH,
  lastRunStatus: null,
  ...overrides,
});

const MODEL_TEXT = "Three items worth reading today.";
const answer = (text = MODEL_TEXT, finishReason = "stop") => ({
  text,
  finishReason,
  steps: [{}],
  totalUsage: { inputTokens: 10, outputTokens: 20 },
  providerMetadata: undefined,
});

const recordedRun = () => mocks.createAutopilotRun.mock.calls[0][0];
const workflowUpdate = () => mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getSession.mockResolvedValue({ user: { id: OWNER } });
  mocks.getAutopilotWorkflowById.mockResolvedValue(workflow());
  mocks.createAutopilotRun.mockImplementation(async (input: Record<string, unknown>) => ({ id: "run-1", ...input }));
  mocks.updateAutopilotWorkflowByUserId.mockResolvedValue({ id: "wf-1" });
  mocks.generateText.mockResolvedValue(answer());
  mocks.checkTokenBudget.mockResolvedValue({ allowed: true });
  mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: null });
  mocks.createChat.mockResolvedValue({ id: "chat-1" });
});

describe("POST /api/autopilot/workflows/[id]/run: the workflow really runs", () => {
  it("calls the model with the workflow's prompt, saves the answer in the owner's chat and records it", async () => {
    const res = await runNow();

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ run: { status: "success", summary: MODEL_TEXT }, chatId: "chat-1" });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.generateText.mock.calls[0][0]).toMatchObject({ prompt: "Summarize the news" });
    expect(mocks.createChat).toHaveBeenCalledWith(OWNER, "Autopilot: Digest");
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: "chat-1", content: MODEL_TEXT }));
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: OWNER, route: "/api/autopilot/workflows/[workflowId]/run" }),
    );
    expect(workflowUpdate()).toEqual({ lastRunStatus: "success", lastRunAt: expect.any(Date) });
  });

  it.each([
    ["token", () => mocks.checkTokenBudget.mockResolvedValue({ allowed: true, unverified: true })],
    ["dollar", () => mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: null, unverified: true })],
  ])("still runs when the %s budget cannot be checked: its owner is there", async (_name, breakBudget) => {
    breakBudget();

    const res = await runNow();

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ run: { status: "success" } });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("does not call the model when a budget is used up, and records a failure", async () => {
    mocks.checkTokenBudget.mockResolvedValueOnce({ allowed: false, reason: "daily limit" });
    await runNow();
    mocks.reserveDollarBudget.mockResolvedValueOnce({ allowed: false, reason: "monthly limit", reservation: null });
    await runNow();

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun.mock.calls.map(([run]) => [run.status, run.errorMessage])).toEqual([
      ["failed", "Token budget exhausted: daily limit"],
      ["failed", "Usage limit reached: monthly limit"],
    ]);
    expect(workflowUpdate().lastRunStatus).toBe("failed");
  });

  it.each([
    ["the model call fails", () => mocks.generateText.mockRejectedValue(new Error("provider down"))],
    ["the answer is empty", () => mocks.generateText.mockResolvedValue(answer("  "))],
    ["the answer is cut", () => mocks.generateText.mockResolvedValue(answer("Three it", "length"))],
  ])("records a failure when %s", async (_name, arrange) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    arrange();

    const res = await runNow();

    expect((await res.json()).run.status).toBe("failed");
    expect(workflowUpdate().lastRunStatus).toBe("failed");
  });
});

describe("POST /api/autopilot/workflows/[id]/run: one run at a time", () => {
  it("a double click calls the model once; the second request answers 409", async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.generateText.mockImplementation(() => new Promise((resolve) => (finish = resolve)));

    const first = runNow();
    await vi.waitFor(() => expect(mocks.generateText).toHaveBeenCalledTimes(1));
    const second = await runNow();

    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: RUN_IN_PROGRESS_MESSAGE });
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);

    finish(answer());
    expect((await first).status).toBe(201);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.createAutopilotRun).toHaveBeenCalledTimes(1);
  });

  it("a counter that cannot answer is not shown as a run in progress", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const slot = vi.spyOn(runSlot, "takeRunSlot").mockResolvedValue({
      allowed: false,
      limit: 1,
      remaining: 0,
      retryAfterSeconds: 120,
      unavailable: true,
    });

    const res = await runNow();
    slot.mockRestore();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: RUN_UNAVAILABLE_MESSAGE });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join("\n")).toContain("autopilot.run_now.run_slot_unavailable");
    error.mockRestore();
  });

  it("two requests at the same instant start one run", async () => {
    const statuses = (await Promise.all([runNow(), runNow()])).map((res) => res.status).sort();

    expect(statuses).toEqual([201, 409]);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("the workflow can run again once a run ended, even badly", async () => {
    mocks.createAutopilotRun.mockRejectedValueOnce(missingColumnError("autopilot_run", "reasonCode"));

    expect((await runNow()).status).toBe(503);
    expect((await runNow()).status).toBe(201);
    expect((await runNow()).status).toBe(201);
  });
});

describe("a run whose result cannot be recorded", () => {
  it("says so instead of claiming a success, and logs no content", async () => {
    mocks.createAutopilotRun.mockRejectedValue(postgresError("57P01", `insert failed: ${MODEL_TEXT}`));

    const res = await runNow();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: RUN_NOT_RECORDED_MESSAGE });
    const line = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toMatchObject({ event: "autopilot.run_now.run_record_failed", errorCode: "57P01" });
    expect(line).not.toContain(MODEL_TEXT);
  });

  it("still returns the run when only the workflow's last-run fields fail", async () => {
    mocks.updateAutopilotWorkflowByUserId.mockRejectedValue(postgresError("57P01", "connection terminated"));

    const res = await runNow();

    expect(res.status).toBe(201);
    expect((await res.json()).run.status).toBe("success");
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});

describe("runNowToast", () => {
  it("reads as a success only for a recorded success", () => {
    expect(runNowToast("Digest", { status: "success", mode: "active" }, true)).toEqual({
      message: '"Digest" run complete. The result is in your chats.',
      tone: "success",
    });
    expect(runNowToast("Digest", { status: "success", mode: "active" }, false).message).toBe('"Digest" run complete');
    expect(runNowToast("Digest", { status: "success", mode: "observe" }, false).message).toBe('"Digest" dry run complete');
    expect(runNowToast("Digest", { status: "failed", mode: "active" }, true)).toEqual({
      message: '"Digest" failed. The reason is in the run history.',
      tone: "error",
    });
    expect(runNowToast("Digest", { status: "refused", mode: "active" }, false).tone).toBe("error");
  });
});

describe("POST /api/autopilot/workflows/[id]/run: the policy check of the cron", () => {
  it("refuses an active workflow approved under another policy, and never records a success", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ policyHash: STALE_HASH }));

    const res = await runNow();

    expect(res.status).toBe(201);
    expect((await res.json()).run).toMatchObject({ status: "refused", reasonCode: "policy_changed" });
    expect(recordedRun()).toMatchObject({
      workflowId: "wf-1",
      userId: OWNER,
      status: "refused",
      mode: "active",
      reasonCode: "policy_changed",
      summary: expect.stringMatching(/^Refused: the tools Autopilot may use changed/),
    });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(workflowUpdate()).toMatchObject({ lastRunStatus: "refused", lastRunAt: expect.any(Date) });
    for (const [, , updates] of mocks.updateAutopilotWorkflowByUserId.mock.calls) {
      expect(updates.lastRunStatus).not.toBe("success");
    }
    for (const [input] of mocks.createAutopilotRun.mock.calls) {
      expect(input.status).not.toBe("success");
    }
  });

  it("leaves a workflow whose last run was refused refused, so the page keeps offering the approval", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ policyHash: STALE_HASH, lastRunStatus: "refused" }));

    await runNow();

    expect(recordedRun().status).toBe("refused");
    expect(workflowUpdate().lastRunStatus).toBe("refused");
  });

  it("records the success when the policy is the one the owner approved", async () => {
    const res = await runNow();

    expect(res.status).toBe(201);
    expect(recordedRun()).toMatchObject({ status: "success", mode: "active" });
    expect(recordedRun().reasonCode).toBeUndefined();
    expect(workflowUpdate()).toMatchObject({ lastRunStatus: "success", lastRunAt: expect.any(Date) });
  });

  it("does not refuse a workflow that predates the hash while the policy is empty", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ policyHash: null }));

    await runNow();

    expect(recordedRun().status).toBe("success");
  });

  it("does not refuse a dry run: observe mode runs under the policy in force", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ mode: "observe", policyHash: STALE_HASH }));

    await runNow();

    expect(recordedRun()).toMatchObject({ status: "success", mode: "observe" });
    expect(mocks.createChat).not.toHaveBeenCalled();
  });

  it("does not run a paused workflow, another owner's workflow, or an anonymous request", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ status: "paused", policyHash: STALE_HASH }));
    expect((await runNow()).status).toBe(400);

    mocks.getAutopilotWorkflowById.mockResolvedValue(workflow({ userId: "someone-else" }));
    expect((await runNow()).status).toBe(404);

    mocks.getSession.mockResolvedValue(null);
    expect((await runNow()).status).toBe(401);

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun).not.toHaveBeenCalled();
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
  });
});

describe("a database behind the code (an Autopilot column is missing)", () => {
  it("Run now answers 503 naming the migration file when the workflow cannot be read", async () => {
    mocks.getAutopilotWorkflowById.mockRejectedValue(missingColumnError("autopilot_workflow", "policyHash"));

    const res = await runNow();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "autopilot_schema_outdated", migration: AUTOPILOT_MIGRATION_FILE });
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("Run now answers 503 when the run cannot be recorded", async () => {
    mocks.createAutopilotRun.mockRejectedValue(missingColumnError("autopilot_run", "reasonCode"));

    const res = await runNow();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "autopilot_schema_outdated" });
  });

  it("the runs list answers 503 too, and the line it logs holds no SQL", async () => {
    mocks.getRecentAutopilotRunsByUserId.mockRejectedValue(missingColumnError("autopilot_run", "toolCalls"));

    const res = await listRuns(new Request("http://localhost/api/autopilot/runs"));

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "autopilot_schema_outdated" });
    const line = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toMatchObject({ event: "autopilot.schema.outdated", errorCode: "42703" });
    expect(line).not.toContain("select");
  });

  it("does not hide another database error", async () => {
    mocks.getAutopilotWorkflowById.mockRejectedValue(postgresError("57P01", "connection terminated"));
    await expect(runNow()).rejects.toThrow("connection terminated");

    mocks.getRecentAutopilotRunsByUserId.mockRejectedValue(postgresError("57P01", "connection terminated"));
    await expect(listRuns(new Request("http://localhost/api/autopilot/runs"))).rejects.toThrow("connection terminated");

    expect(console.error).not.toHaveBeenCalled();
  });
});
