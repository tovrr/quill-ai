import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SECRET = "test-cron-secret";

type DueRow = {
  id: string;
  userId: string;
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  nextRunAt: Date;
};

type OrderSpec = { dir: "asc" | "desc"; column: string };

const mocks = vi.hoisted(() => ({
  dueRows: [] as unknown[],
  /** When set, the due-workflows query rejects with it. */
  dueQueryError: undefined as unknown,
  limit: vi.fn(),
  generateText: vi.fn(),
  resolveModelForMode: vi.fn(),
  checkTokenBudget: vi.fn(),
  reserveDollarBudget: vi.fn(),
  resolveUserEntitlements: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  createAutopilotRun: vi.fn(),
  updateAutopilotWorkflowByUserId: vi.fn(),
  unclaimAutopilotWorkflow: vi.fn(),
  releaseBudget: vi.fn(),
  recordModelUsage: vi.fn(),
  purgeOldAgentActions: vi.fn(),
  purgeOldAgentRequests: vi.fn(),
  purgeOldAnswerReports: vi.fn(),
  sendAnswerReportNotice: vi.fn(),
  purgeExpiredRateLimitCounters: vi.fn(),
  checkRateLimit: vi.fn(),
  claimedAt: vi.fn(),
  releaseRateLimit: vi.fn(),
  scheduleAlert: vi.fn(),
}));

// asc()/desc() return a marker the db mock below can sort by. Everything else in
// drizzle-orm stays real, so the schema and the route's where() clauses still build.
vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    asc: (column: { name: string }) => ({ dir: "asc", column: column.name }),
    desc: (column: { name: string }) => ({ dir: "desc", column: column.name }),
  };
});

// The chain honours orderBy (rows come back sorted) but not limit: it hands back every
// row, so the route's own cap is what the "never runs more than" test exercises.
vi.mock("@/db", () => {
  let order: OrderSpec[] = [];
  const chain = {
    select: () => {
      order = [];
      return chain;
    },
    from: () => chain,
    where: () => chain,
    // The shared-turns expression comes first (see autopilot-due-workflows.test.ts); only the dates are sorted here.
    orderBy: (...specs: OrderSpec[]) => {
      order = specs.filter((spec) => spec.dir);
      return chain;
    },
    limit: (n: number) => {
      mocks.limit(n);
      if (mocks.dueQueryError) return Promise.reject(mocks.dueQueryError);
      const rows = [...(mocks.dueRows as Record<string, unknown>[])];
      for (const { dir, column } of [...order].reverse()) {
        const sign = dir === "asc" ? 1 : -1;
        rows.sort((a, b) => sign * (new Date(a[column] as Date).getTime() - new Date(b[column] as Date).getTime()));
      }
      return Promise.resolve(rows);
    },
  };
  return { db: chain };
});

// Only generateText is faked: the tool registry (loaded through the Autopilot tool policy)
// builds its tools with the real tool() and jsonSchema().
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: mocks.generateText,
}));
// The registry's tool modules are never called here; stub what they import.
vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));
vi.mock("@/lib/chat/model-selection", () => ({ resolveModelForMode: mocks.resolveModelForMode }));
vi.mock("@/lib/chat/token-budgets", () => ({ checkTokenBudget: mocks.checkTokenBudget }));
vi.mock("@/lib/chat/budget-reservations", () => ({
  reserveDollarBudget: mocks.reserveDollarBudget,
  releaseBudget: mocks.releaseBudget,
  EXPECTED_OUTPUT_TOKENS: { fast: 2_000 },
  estimateCallCostUsd: () => 0.001,
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/data/agent-actions", () => ({ purgeOldAgentActions: mocks.purgeOldAgentActions }));
vi.mock("@/lib/data/answer-reports", () => ({ purgeOldAnswerReports: mocks.purgeOldAnswerReports }));
vi.mock("@/lib/email/answer-report-notice", () => ({ sendAnswerReportNotice: mocks.sendAnswerReportNotice }));
vi.mock("@/lib/data/agent-control", () => ({ purgeOldAgentRequests: mocks.purgeOldAgentRequests }));
vi.mock("@/lib/observability/rate-limit-postgres", () => ({
  purgeExpiredRateLimitCounters: mocks.purgeExpiredRateLimitCounters,
}));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  releaseRateLimit: mocks.releaseRateLimit,
}));
vi.mock("@/lib/push/alerts", async (original) => ({
  ...(await original<typeof import("@/lib/push/alerts")>()),
  scheduleAlert: mocks.scheduleAlert,
}));
vi.mock("@/lib/data/db-helpers", () => ({
  // The claim is the first update of a workflow; null means that another pass took it.
  claimDueAutopilotWorkflow: (id: string, userId: string, now: Date, nextRunAt: Date | null) => {
    mocks.claimedAt(now);
    return mocks.updateAutopilotWorkflowByUserId(id, userId, { nextRunAt });
  },
  unclaimAutopilotWorkflow: mocks.unclaimAutopilotWorkflow,
  createChat: mocks.createChat,
  saveMessage: mocks.saveMessage,
  createAutopilotRun: mocks.createAutopilotRun,
  updateAutopilotWorkflowByUserId: mocks.updateAutopilotWorkflowByUserId,
}));

import { jsonSchema, tool } from "ai";
import { CronExpressionParser } from "cron-parser";
import { GET, POST } from "@/app/api/autopilot/cron/route";
import { MAX_WORKFLOWS_PER_INVOCATION, SUMMARY_MAX_CHARS } from "@/lib/autopilot/run-workflow";
import { AUTOPILOT_TOOL_ALLOWLIST, currentAutopilotPolicyHash } from "@/lib/autopilot/tool-policy";
import { GUIDES } from "@/lib/docs/guides";
import { buildLoopGuardMessage } from "@/lib/agent/loop-guards";
import { TOOL_REGISTRY, type ToolSpec } from "@/lib/tools/registry";
import { AUTOPILOT_MIGRATION_FILE } from "@/lib/autopilot/schema-guard";
import { missingColumnError, postgresError } from "./helpers/db-errors";

function workflow(n: number, overrides: Partial<DueRow> = {}): DueRow {
  return {
    id: `wf-${n}`,
    userId: `owner-${n}`,
    name: `Workflow ${n}`,
    prompt: `Summarize the news for workflow ${n}`,
    cronExpression: "0 9 * * *",
    timezone: "UTC",
    // Workflow n is due n minutes after the previous one: a higher n is a later nextRunAt.
    nextRunAt: new Date(Date.UTC(2026, 9, 1, 0, n)),
    ...overrides,
  };
}

function cronRequest(method: "GET" | "POST", authorization?: string) {
  return new NextRequest("http://localhost/api/autopilot/cron", {
    method,
    headers: authorization ? { authorization } : undefined,
  });
}

const MODEL_TEXT = "Here is your daily digest: three items worth reading today.";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.CRON_SECRET = SECRET;

  mocks.dueRows = [];
  mocks.dueQueryError = undefined;
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false });
  mocks.checkTokenBudget.mockResolvedValue({ allowed: true, dailyUsed: 0, monthlyUsed: 0 });
  mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: null });
  mocks.resolveModelForMode.mockResolvedValue({ model: { id: "fake-model" }, provider: "google", modelId: "fake-model-id" });
  mocks.generateText.mockResolvedValue({
    text: `  ${MODEL_TEXT}  `,
    finishReason: "stop",
    steps: [],
    totalUsage: { inputTokens: 12, outputTokens: 34, totalTokens: 46 },
    providerMetadata: undefined,
  });
  mocks.createChat.mockImplementation(async (userId: string) => ({ id: `chat-for-${userId}` }));
  mocks.saveMessage.mockResolvedValue({ id: "msg-1" });
  mocks.createAutopilotRun.mockResolvedValue({ id: "run-1" });
  mocks.updateAutopilotWorkflowByUserId.mockResolvedValue({ id: "wf" });
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  mocks.releaseRateLimit.mockResolvedValue(undefined);
  mocks.recordModelUsage.mockResolvedValue(undefined);
  mocks.purgeOldAgentActions.mockResolvedValue(0);
  mocks.purgeOldAgentRequests.mockResolvedValue(0);
  mocks.purgeOldAnswerReports.mockResolvedValue(0);
  mocks.purgeExpiredRateLimitCounters.mockResolvedValue(0);
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("autopilot cron: authorization", () => {
  it("GET without Authorization returns 401 and runs nothing", async () => {
    mocks.dueRows = [workflow(1)];
    const res = await GET(cronRequest("GET"));
    expect(res.status).toBe(401);
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createChat).not.toHaveBeenCalled();
  });

  it("GET with a wrong bearer returns 401", async () => {
    const res = await GET(cronRequest("GET", "Bearer wrong-secret"));
    expect(res.status).toBe(401);
  });

  it("returns 401 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(cronRequest("GET", "Bearer undefined"));
    expect(res.status).toBe(401);
  });

  it("POST without Authorization returns 401", async () => {
    const res = await POST(cronRequest("POST"));
    expect(res.status).toBe(401);
  });
});

describe("autopilot cron: agent action log purge", () => {
  it("purges old agent actions on every authorized run, even when nothing is due", async () => {
    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(mocks.purgeOldAgentActions).toHaveBeenCalledTimes(1);
    expect(mocks.purgeOldAgentRequests).toHaveBeenCalledTimes(1);
    expect(mocks.purgeOldAnswerReports).toHaveBeenCalledTimes(1);
    expect(mocks.sendAnswerReportNotice).toHaveBeenCalledTimes(1);
    expect(mocks.purgeExpiredRateLimitCounters).toHaveBeenCalledTimes(1);
  });

  it("does not purge for an unauthorized caller", async () => {
    await GET(cronRequest("GET", "Bearer wrong-secret"));
    expect(mocks.purgeOldAgentActions).not.toHaveBeenCalled();
    expect(mocks.purgeExpiredRateLimitCounters).not.toHaveBeenCalled();
  });

  it("still runs the due workflows when the purge fails", async () => {
    mocks.purgeOldAgentActions.mockResolvedValue(null);
    mocks.purgeExpiredRateLimitCounters.mockResolvedValue(null);
    mocks.dueRows = [workflow(1)];
    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ran: 1 });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });
});

describe("autopilot cron: running a due workflow as its owner", () => {
  it("GET with the bearer returns ran: 0 when nothing is due", async () => {
    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ran: 0 });
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it.each([
    ["whole", SUMMARY_MAX_CHARS],
    ["up to the limit", SUMMARY_MAX_CHARS + 500],
  ])("keeps a long answer %s in the run history", async (_, length) => {
    mocks.dueRows = [workflow(1)];
    const long = "A line of the result. ".repeat(SUMMARY_MAX_CHARS).slice(0, length - 1) + ".";
    mocks.generateText.mockResolvedValueOnce({ ...(await mocks.generateText()), text: long });
    mocks.generateText.mockClear();
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(mocks.createAutopilotRun.mock.calls[0][0].summary).toBe(long.slice(0, SUMMARY_MAX_CHARS));
  });

  it("the guide gives the real length of a result in the run history", () => {
    const steps = GUIDES.find((guide) => guide.slug === "autopilot")?.blocks.flatMap((block) => block.steps ?? []).join(" ");
    expect(steps).toContain(`Nirlo keeps the first ${SUMMARY_MAX_CHARS.toLocaleString("en-US")} characters of each result.`);
  });

  it("creates the chat for workflow.userId, saves the assistant text and stores the model text as the run summary", async () => {
    const due = workflow(1);
    mocks.dueRows = [due];

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ran: 1, results: [{ id: "wf-1", status: "success" }] });

    // Budget is checked for the owner, not a guest.
    expect(mocks.checkTokenBudget).toHaveBeenCalledWith("owner-1", "free", expect.any(Number));
    expect(mocks.resolveModelForMode).toHaveBeenCalledWith("fast", false);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.generateText.mock.calls[0][0]).toMatchObject({ prompt: due.prompt });

    // The chat and the message belong to the owner.
    expect(mocks.createChat).toHaveBeenCalledTimes(1);
    expect(mocks.createChat.mock.calls[0][0]).toBe("owner-1");
    expect(mocks.saveMessage).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: "chat-for-owner-1", role: "assistant", content: MODEL_TEXT }),
    );

    // Order: chat, then the assistant message, then the run.
    const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];
    expect(order(mocks.createChat)).toBeLessThan(order(mocks.saveMessage));
    expect(order(mocks.saveMessage)).toBeLessThan(order(mocks.createAutopilotRun));

    // Usage is recorded against the owner and the chat.
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "owner-1",
        chatId: "chat-for-owner-1",
        route: "/api/autopilot/cron",
        provider: "google",
        model: "fake-model-id",
      }),
    );

    // The run summary is the model text, not a streamed fragment.
    expect(mocks.createAutopilotRun).toHaveBeenCalledTimes(1);
    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run).toMatchObject({ workflowId: "wf-1", userId: "owner-1", status: "success", summary: MODEL_TEXT });
    expect(run.summary).not.toMatch(/data:|\[DONE\]|"type":/);
    expect(run.errorMessage).toBeUndefined();

    // The workflow is claimed (rescheduled) before the model is called, then the run is recorded.
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledTimes(2);
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenNthCalledWith(1, "wf-1", "owner-1", {
      nextRunAt: expect.any(Date),
    });
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenNthCalledWith(
      2,
      "wf-1",
      "owner-1",
      expect.objectContaining({ lastRunAt: expect.any(Date), lastRunStatus: "success" }),
    );
    expect(mocks.updateAutopilotWorkflowByUserId.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.generateText.mock.invocationCallOrder[0],
    );
  });

  it("uses the pro budget tier for an owner with paid access", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.checkTokenBudget).toHaveBeenCalledWith("owner-1", "pro", expect.any(Number));
  });

  it("POST (manual run) behaves like GET", async () => {
    mocks.dueRows = [workflow(1)];

    const res = await POST(cronRequest("POST", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(mocks.createAutopilotRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: "success", summary: MODEL_TEXT }),
    );
  });
});

describe("autopilot cron: failures", () => {
  it("records a failed run without calling the model when the monthly spending limit is reached", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.reserveDollarBudget.mockResolvedValue({
      allowed: false,
      reason: "Monthly usage limit reached. It resets on the 1st of next month (UTC).",
      reservation: null,
    });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(await res.json()).toMatchObject({ ran: 1, results: [{ id: "wf-1", status: "failed" }] });
    expect(mocks.generateText).not.toHaveBeenCalled();
    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run.summary).toContain("Usage limit reached");
    expect(run.summary).toContain("Monthly usage limit reached");
  });

  it("records a failed run with an explicit reason when the token budget is exhausted, and does not call the model", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.checkTokenBudget.mockResolvedValue({
      allowed: false,
      reason: "Daily token limit reached (100,000 / 100,000). Upgrade to Pro for 10x higher limits.",
    });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(await res.json()).toMatchObject({ ran: 1, results: [{ id: "wf-1", status: "failed" }] });

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.saveMessage).not.toHaveBeenCalled();

    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run.status).toBe("failed");
    expect(run.summary).toContain("Token budget exhausted");
    expect(run.summary).toContain("Daily token limit reached");
    expect(run.errorMessage).toBe(run.summary);

    // The workflow still moves on to its next slot instead of retrying every hour.
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", "owner-1", {
      nextRunAt: expect.any(Date),
    });
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith(
      "wf-1",
      "owner-1",
      expect.objectContaining({ lastRunStatus: "failed" }),
    );
  });

  it("records a failed run when the model call throws", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.generateText.mockRejectedValue(new Error("provider unavailable"));

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run).toMatchObject({ status: "failed", summary: "provider unavailable", errorMessage: "provider unavailable" });
    expect(mocks.createChat).not.toHaveBeenCalled();
  });

  it("records a failed run when no model provider is configured", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.resolveModelForMode.mockRejectedValue(new Error("No model provider configured for fast mode."));

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run.status).toBe("failed");
    expect(run.summary).toContain("No model provider configured");
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("fails an empty model answer without creating an empty chat", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.generateText.mockResolvedValue({ text: "   ", finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined });

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    const run = mocks.createAutopilotRun.mock.calls[0][0];
    expect(run).toMatchObject({ status: "failed", summary: "The model returned an empty response." });
    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
  });

  it("keeps the model result as a success when the chat cannot be saved, and still records usage", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.createChat.mockRejectedValue(new Error("db down"));

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.createAutopilotRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: "success", summary: MODEL_TEXT }),
    );
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "owner-1", chatId: undefined }),
    );
  });

  it("keeps going when one workflow's run record cannot be saved", async () => {
    mocks.dueRows = [workflow(1), workflow(2)];
    mocks.createAutopilotRun.mockRejectedValueOnce(new Error("insert failed")).mockResolvedValue({ id: "run-2" });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    const body = await res.json();

    expect(body.ran).toBe(2);
    expect(body.results).toEqual([
      { id: "wf-1", status: "failed" },
      { id: "wf-2", status: "success" },
    ]);
  });
});

describe("autopilot cron: bookkeeping failures", () => {
  /** What a failed Drizzle write looks like: the message carries the SQL params. */
  function drizzleWriteError(leaked: string) {
    const err = new Error(`Failed query: insert into "autopilot_run" ...\nparams: ${leaked}`);
    err.name = "DrizzleQueryError";
    err.cause = Object.assign(new Error("connection terminated"), { code: "57P01" });
    return err;
  }

  it("still moves nextRunAt forward when the run record cannot be saved", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.createAutopilotRun.mockRejectedValue(new Error("insert failed"));
    const before = Date.now();

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    const nextRunAts = mocks.updateAutopilotWorkflowByUserId.mock.calls
      .map(([, , updates]) => updates.nextRunAt as Date | undefined)
      .filter((nextRunAt): nextRunAt is Date => nextRunAt instanceof Date);
    expect(nextRunAts.length).toBeGreaterThan(0);
    for (const nextRunAt of nextRunAts) {
      expect(nextRunAt.getTime()).toBeGreaterThan(before);
    }
    // The last-run fields are written even though the run record was lost.
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith(
      "wf-1",
      "owner-1",
      expect.objectContaining({ lastRunStatus: "success" }),
    );
  });

  it("does not call the model, and logs the workflow id, when nextRunAt cannot be moved", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.updateAutopilotWorkflowByUserId.mockRejectedValue(drizzleWriteError("a prompt-sized secret"));

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(await res.json()).toMatchObject({ ran: 0, skipped: 1, results: [{ id: "wf-1", status: "skipped" }] });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun).not.toHaveBeenCalled();

    expect(console.error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0] as string)).toEqual({
      event: "autopilot.cron.claim_failed",
      workflowId: "wf-1",
      errorName: "DrizzleQueryError",
      errorCode: "57P01",
    });
  });

  it("does not bill the workflow again on later ticks while its update keeps failing", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.updateAutopilotWorkflowByUserId.mockRejectedValue(new Error("db read-only"));

    for (let tick = 0; tick < 3; tick += 1) {
      await GET(cronRequest("GET", `Bearer ${SECRET}`));
    }

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("runs the other due workflows when one workflow's update fails", async () => {
    mocks.dueRows = [workflow(1), workflow(2), workflow(3)];
    mocks.updateAutopilotWorkflowByUserId.mockImplementation(async (workflowId: string) => {
      if (workflowId === "wf-2") throw new Error("update failed");
      return { id: workflowId };
    });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    const body = await res.json();

    expect(body.results).toEqual([
      { id: "wf-1", status: "success" },
      { id: "wf-2", status: "skipped" },
      { id: "wf-3", status: "success" },
    ]);
    expect(body).toMatchObject({ ran: 2, skipped: 1 });
    expect(mocks.generateText.mock.calls.map(([args]) => args.prompt)).toEqual([
      workflow(1).prompt,
      workflow(3).prompt,
    ]);
  });

  it("keeps the run record and the other workflows when only the last-run update fails", async () => {
    mocks.dueRows = [workflow(1), workflow(2)];
    // Call 1 is wf-1's claim, call 2 is wf-1's last-run update.
    mocks.updateAutopilotWorkflowByUserId
      .mockResolvedValueOnce({ id: "wf-1" })
      .mockRejectedValueOnce(drizzleWriteError("run summary text"))
      .mockResolvedValue({ id: "wf-2" });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    const body = await res.json();

    expect(mocks.createAutopilotRun).toHaveBeenCalledTimes(2);
    expect(body.results).toEqual([
      { id: "wf-1", status: "failed" },
      { id: "wf-2", status: "success" },
    ]);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0] as string)).toMatchObject({
      event: "autopilot.cron.workflow_update_failed",
      workflowId: "wf-1",
    });
  });

  it("logs a lost run record with the workflow id and no prompt, answer or SQL parameters", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.createAutopilotRun.mockRejectedValue(drizzleWriteError(MODEL_TEXT));

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(console.error).toHaveBeenCalledTimes(1);
    const line = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toEqual({
      event: "autopilot.cron.run_record_failed",
      workflowId: "wf-1",
      errorName: "DrizzleQueryError",
      errorCode: "57P01",
    });
    expect(line).not.toContain(MODEL_TEXT);
    expect(line).not.toContain(workflow(1).prompt);
    expect(line).not.toContain(SECRET);
  });

  it("logs the message of a bug in the code, which holds no data", async () => {
    mocks.dueRows = [workflow(1)];
    // Thrown, not rejected: it escapes the allSettled and reaches the route's outer catch.
    mocks.createAutopilotRun.mockImplementation(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'id')");
    });

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(await res.json()).toMatchObject({ results: [{ id: "wf-1", status: "failed" }] });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0] as string)).toEqual({
      event: "autopilot.cron.workflow_failed",
      workflowId: "wf-1",
      errorName: "TypeError",
      errorMessage: "Cannot read properties of undefined (reading 'id')",
    });
  });

  it("keeps the message out of the log when the unexpected error is a database error", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.createAutopilotRun.mockImplementation(() => {
      throw drizzleWriteError(MODEL_TEXT);
    });

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(console.error).toHaveBeenCalledTimes(1);
    const line = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toEqual({
      event: "autopilot.cron.workflow_failed",
      workflowId: "wf-1",
      errorName: "DrizzleQueryError",
      errorCode: "57P01",
    });
    expect(line).not.toContain(MODEL_TEXT);
  });

  it("does not put the saved text in the log when the chat cannot be saved", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.saveMessage.mockRejectedValue(drizzleWriteError(MODEL_TEXT));

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(console.warn).toHaveBeenCalledTimes(1);
    const line = vi.mocked(console.warn).mock.calls[0][0] as string;
    expect(JSON.parse(line)).toMatchObject({ event: "autopilot.run.persist_failed", workflowId: "wf-1" });
    expect(line).not.toContain(MODEL_TEXT);
  });
});

describe("autopilot cron: model timeout", () => {
  const TIMEOUT_SUMMARY = "The model did not answer within 50 s.";

  function timeoutError() {
    return new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }

  // The AI SDK's own error classes name themselves AI_*; an abort can sit under `cause`
  // (APICallError) or `lastError` (RetryError).
  function aiSdkError(name: string, message: string, wrapped: Record<string, unknown>) {
    const err = new Error(message);
    err.name = name;
    return Object.assign(err, wrapped);
  }

  async function summaryAfter(error: unknown) {
    mocks.dueRows = [workflow(1)];
    mocks.generateText.mockRejectedValue(error);
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
    return mocks.createAutopilotRun.mock.calls[0][0].summary as string;
  }

  it("explains a plain timeout", async () => {
    expect(await summaryAfter(timeoutError())).toBe(TIMEOUT_SUMMARY);
  });

  it("explains a timeout the AI SDK wrapped in its own error (cause)", async () => {
    const wrapped = aiSdkError("AI_APICallError", "Cannot connect to API: The operation was aborted", {
      cause: timeoutError(),
    });
    expect(await summaryAfter(wrapped)).toBe(TIMEOUT_SUMMARY);
  });

  it("explains a timeout under a RetryError (lastError)", async () => {
    const wrapped = aiSdkError("AI_RetryError", "Failed after 3 attempts. Last error: aborted", {
      reason: "maxRetriesExceeded",
      errors: [timeoutError()],
      lastError: timeoutError(),
    });
    expect(await summaryAfter(wrapped)).toBe(TIMEOUT_SUMMARY);
  });

  it("counts a call cut by the timeout at its expected cost", async () => {
    const reservation = { key: "budget:user:owner-1:x" };
    mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation });
    await summaryAfter(timeoutError());
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "owner-1",
        usage: { inputTokens: Math.ceil(workflow(1).prompt.length / 4), outputTokens: 2_000, estimated: true },
        reservation,
      }),
    );
  });

  it("does not count a call that failed for another reason", async () => {
    await summaryAfter(new Error("429 Too Many Requests"));
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
    expect(mocks.releaseBudget).toHaveBeenCalled();
  });

  it("keeps the raw message for a wrapped error that is not an abort", async () => {
    const wrapped = aiSdkError("AI_APICallError", "Quota exceeded", { cause: new Error("429 Too Many Requests") });
    expect(await summaryAfter(wrapped)).toBe("Quota exceeded");
  });

  it("does not loop on an error whose cause points back at itself", async () => {
    const loop = new Error("loop") as Error & { cause?: unknown };
    loop.cause = loop;
    expect(await summaryAfter(loop)).toBe("loop");
  });
});

describe("autopilot cron: never two runs at once", () => {
  const run = () => GET(cronRequest("GET", `Bearer ${SECRET}`));

  it("does not run a workflow that another pass claimed first", async () => {
    mocks.dueRows = [workflow(1), workflow(2)];
    mocks.updateAutopilotWorkflowByUserId.mockResolvedValueOnce(null);
    expect(await (await run()).json()).toMatchObject({ ran: 1, skipped: 1, results: [{ id: "wf-1", status: "skipped" }, { id: "wf-2" }] });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.releaseRateLimit).toHaveBeenCalledTimes(2);
  });

  it("leaves a workflow due, unclaimed, while its owner is running it by hand", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.checkRateLimit.mockResolvedValue({ allowed: false });
    expect(await (await run()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "autopilot:running:workflow:wf-1", max: 1 }));
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
    // The slot belongs to the run in progress.
    expect(mocks.releaseRateLimit).not.toHaveBeenCalled();
  });

  it("still runs every workflow when the slot counter cannot answer, and logs an error for each", async () => {
    mocks.dueRows = [workflow(1), workflow(2)];
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, unavailable: true });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await (await run()).json()).toMatchObject({ ran: 2, skipped: 0 });
    expect(mocks.generateText).toHaveBeenCalledTimes(2);
    const logged = error.mock.calls.flat().join("\n");
    for (const id of ["wf-1", "wf-2"]) expect(logged).toContain(`{"event":"autopilot.cron.run_slot_unavailable","workflowId":"${id}"}`);
    expect(warn.mock.calls.flat().join("\n")).not.toContain("already_running");
    // No slot was taken, so none is given back: it could be the one of a run by hand.
    expect(mocks.releaseRateLimit).not.toHaveBeenCalled();
    error.mockRestore();
    warn.mockRestore();
  });

  it("does not run a workflow claimed by another pass, even when the slot counter cannot answer", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, unavailable: true });
    mocks.updateAutopilotWorkflowByUserId.mockResolvedValueOnce(null);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await (await run()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("gives the slot back after a run, and when the claim fails", async () => {
    mocks.dueRows = [workflow(1)];
    await run();
    expect(mocks.releaseRateLimit).toHaveBeenCalledWith("autopilot:running:workflow:wf-1");
    mocks.updateAutopilotWorkflowByUserId.mockRejectedValue(new Error("db read-only"));
    await run();
    expect(mocks.releaseRateLimit).toHaveBeenCalledTimes(2);
  });
});

describe("autopilot cron: a budget that cannot be checked", () => {
  const run = () => GET(cronRequest("GET", `Bearer ${SECRET}`));
  const errors = () => vi.mocked(console.error).mock.calls.flat().join("\n");

  it.each([
    ["dollar", () => mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: null, unverified: true })],
    ["token", () => mocks.checkTokenBudget.mockResolvedValue({ allowed: true, unverified: true })],
  ])("calls no model, gives the date back and logs an error (%s budget)", async (_name, breakBudget) => {
    breakBudget();
    mocks.dueRows = [workflow(1)];
    expect(await (await run()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun).not.toHaveBeenCalled();
    const claimed = mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2].nextRunAt;
    expect(mocks.unclaimAutopilotWorkflow).toHaveBeenCalledWith("wf-1", "owner-1", claimed, workflow(1).nextRunAt);
    expect(errors()).toContain('{"event":"autopilot.cron.budget_unavailable","workflowId":"wf-1"}');
    expect(mocks.releaseBudget).toHaveBeenCalled();
    expect(mocks.releaseRateLimit).toHaveBeenCalled();
  });

  it("waits for the next day when the daily budget of the whole site is spent", async () => {
    mocks.reserveDollarBudget.mockResolvedValue({ allowed: false, reason: "Daily limit.", reservation: null, siteLimit: true });
    mocks.dueRows = [workflow(1)];
    expect(await (await run()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun).not.toHaveBeenCalled();
    expect(mocks.unclaimAutopilotWorkflow).toHaveBeenCalledWith("wf-1", "owner-1", expect.anything(), workflow(1).nextRunAt);
    expect(errors()).toContain('{"event":"autopilot.cron.site_budget_reached","workflowId":"wf-1"}');
  });

  it("carries on with the next workflow when the date cannot be given back", async () => {
    mocks.reserveDollarBudget.mockResolvedValueOnce({ allowed: true, reservation: null, unverified: true });
    mocks.unclaimAutopilotWorkflow.mockRejectedValueOnce(new Error("db down"));
    mocks.dueRows = [workflow(1), workflow(2)];
    expect(await (await run()).json()).toMatchObject({ ran: 1, skipped: 1 });
    expect(errors()).toContain("autopilot.cron.unclaim_failed");
  });

  it("does not try a second time when the budget cannot be checked again", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.generateText.mockResolvedValue({ text: "", finishReason: "error", steps: [], totalUsage: {} });
    mocks.reserveDollarBudget
      .mockResolvedValueOnce({ allowed: true, reservation: null })
      .mockResolvedValueOnce({ allowed: true, reservation: null, unverified: true });
    expect(await (await run()).json()).toMatchObject({ ran: 1, results: [{ status: "failed" }] });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
    expect(mocks.unclaimAutopilotWorkflow).not.toHaveBeenCalled();
  });
});

describe("autopilot cron: bounded batch", () => {
  it("asks the database for at most MAX_WORKFLOWS_PER_INVOCATION rows", async () => {
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(mocks.limit).toHaveBeenCalledWith(MAX_WORKFLOWS_PER_INVOCATION);
  });

  it("never runs more than MAX_WORKFLOWS_PER_INVOCATION workflows even if more rows come back", async () => {
    const total = MAX_WORKFLOWS_PER_INVOCATION + 3;
    mocks.dueRows = Array.from({ length: total }, (_, i) => workflow(i + 1));

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    const body = await res.json();

    expect(MAX_WORKFLOWS_PER_INVOCATION).toBeLessThan(total);
    expect(body.ran).toBe(MAX_WORKFLOWS_PER_INVOCATION);
    expect(mocks.generateText).toHaveBeenCalledTimes(MAX_WORKFLOWS_PER_INVOCATION);
    expect(mocks.createChat).toHaveBeenCalledTimes(MAX_WORKFLOWS_PER_INVOCATION);
    expect(mocks.createAutopilotRun).toHaveBeenCalledTimes(MAX_WORKFLOWS_PER_INVOCATION);
  });

  it("runs the oldest nextRunAt first and leaves the newest due workflows for the next tick", async () => {
    // Seven due workflows, handed out of order: wf-n is due n minutes into the day.
    mocks.dueRows = [4, 7, 1, 6, 3, 5, 2].map((n) => workflow(n));

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    const body = await res.json();

    const expected = [1, 2, 3, 4, 5].map((n) => `wf-${n}`);
    expect(body.results.map((r: { id: string }) => r.id)).toEqual(expected);
    expect(mocks.generateText.mock.calls.map(([args]) => args.prompt)).toEqual(
      [1, 2, 3, 4, 5].map((n) => workflow(n).prompt),
    );
  });
});

// ─── Tool policy, observe mode, loop guards ──────────────────────────────────────────

const toolExecute = vi.fn();

function fakeAutopilotTool(): ToolSpec {
  const inputSchema = jsonSchema<{ q: string }>({ type: "object", properties: { q: { type: "string" } }, required: ["q"] });
  return {
    name: "fake_read",
    description: "Reads one thing from the owner's own data and returns it.",
    inputSchema,
    risk: "read",
    requires: { auth: true, paid: false, codeExecution: false },
    approval: "none",
    build: () => tool({ description: "Reads one thing.", inputSchema, execute: async (input) => toolExecute(input) }),
  };
}

type Callable = { execute: (input: unknown, options: unknown) => Promise<unknown> };

/**
 * Makes `fake_read` part of the live registry and of the Autopilot allowlist, the way a
 * later change to the code would, and removes it afterwards. Returns the spec so a test
 * can edit it "after the owner approved".
 */
function installFakeTool(): ToolSpec {
  const spec = fakeAutopilotTool();
  (TOOL_REGISTRY as ToolSpec[]).push(spec);
  (AUTOPILOT_TOOL_ALLOWLIST as string[]).push(spec.name);
  return spec;
}

function uninstallFakeTool() {
  const registry = TOOL_REGISTRY as ToolSpec[];
  const allowlist = AUTOPILOT_TOOL_ALLOWLIST as string[];
  const at = registry.findIndex((spec) => spec.name === "fake_read");
  if (at >= 0) registry.splice(at, 1);
  const listed = allowlist.indexOf("fake_read");
  if (listed >= 0) allowlist.splice(listed, 1);
}

afterEach(uninstallFakeTool);

const lastRun = () => mocks.createAutopilotRun.mock.calls.at(-1)?.[0];

describe("autopilot cron: tool policy hash", () => {
  it("refuses a run after the tool registry changed since the owner approved, with 0 model and 0 tool calls", async () => {
    const spec = installFakeTool();
    const approved = await currentAutopilotPolicyHash();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: approved })];

    // Same policy as approved: the workflow runs.
    let res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(await res.json()).toMatchObject({ results: [{ id: "wf-1", status: "success" }] });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);

    // The registry changes after approval.
    vi.clearAllMocks();
    mocks.generateText.mockResolvedValue({ text: MODEL_TEXT, finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined });
    mocks.createAutopilotRun.mockResolvedValue({ id: "run-2" });
    mocks.updateAutopilotWorkflowByUserId.mockResolvedValue({ id: "wf" });
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false });
    spec.description = "Reads one thing from the owner's own data, and now also writes a log of it.";

    res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ran: 1, results: [{ id: "wf-1", status: "refused" }] });

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(toolExecute).not.toHaveBeenCalled();
    expect(mocks.checkTokenBudget).not.toHaveBeenCalled();
    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();

    expect(lastRun()).toMatchObject({
      workflowId: "wf-1",
      userId: "owner-1",
      status: "refused",
      mode: "active",
      reasonCode: "policy_changed",
    });
    expect(lastRun().summary).toMatch(/^Refused: the tools Autopilot may use changed/);
    expect(lastRun().errorMessage).toBeUndefined();
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenLastCalledWith(
      "wf-1",
      "owner-1",
      expect.objectContaining({ lastRunStatus: "refused" }),
    );
  });

  it("refuses an approved workflow when a tool is added to the policy", async () => {
    const approved = await currentAutopilotPolicyHash();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: approved })];
    installFakeTool();

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(lastRun()).toMatchObject({ status: "refused", reasonCode: "policy_changed" });
  });

  it("keeps running a workflow that predates the hash (no stored hash) while the policy is empty", async () => {
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: null })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(lastRun()).toMatchObject({ status: "success", mode: "active" });
    expect(lastRun().reasonCode).toBeUndefined();
  });

  it("refuses a workflow that predates the hash once the policy gains a tool", async () => {
    installFakeTool();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: null })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(lastRun()).toMatchObject({ status: "refused", reasonCode: "policy_changed" });
  });

  it("refuses only the workflow whose policy changed, and the others still run", async () => {
    installFakeTool();
    const current = await currentAutopilotPolicyHash();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: null }), workflow(2, { mode: "active", policyHash: current })];

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(await res.json()).toMatchObject({
      ran: 2,
      results: [
        { id: "wf-1", status: "refused" },
        { id: "wf-2", status: "success" },
      ],
    });
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });
});

describe("autopilot cron: a run with tools that gives no answer", () => {
  const FINISHED = [
    { inputTokens: 1_000, outputTokens: 100 },
    { inputTokens: 5_000, outputTokens: 200 },
  ];

  /** Runs two steps with a tool, then fails with `error` during the third. */
  async function runCutAfterTwoSteps(error: Error) {
    installFakeTool();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: await currentAutopilotPolicyHash() })];
    mocks.generateText.mockImplementation(async (options: { onStepFinish: (step: unknown) => void }) => {
      FINISHED.forEach((usage, index) =>
        options.onStepFinish({
          text: "",
          toolCalls: [{ toolName: "fake_read", input: { q: `query ${index}` } }],
          content: [{ type: "tool-result" }],
          usage,
        }),
      );
      throw error;
    });
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
  }

  it("counts the real usage of its finished steps, plus the step the timeout cut, once", async () => {
    await runCutAfterTwoSteps(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
    // The third step sends the context of the second again: 5,000 + 200 tokens.
    expect(mocks.recordModelUsage.mock.calls[0][0].usage).toEqual({
      inputTokens: 1_000 + 5_000 + 5_200,
      outputTokens: 100 + 200 + 2_000,
      estimated: true,
    });
  });

  it("counts only its finished steps when the next one fails for another reason", async () => {
    await runCutAfterTwoSteps(new Error("429 Too Many Requests"));
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
    expect(mocks.recordModelUsage.mock.calls[0][0].usage).toEqual({ inputTokens: 6_000, outputTokens: 300 });
  });
});

describe("autopilot cron: observe mode", () => {
  // Stands in for the SDK: it offers the model's tool call to the tool's own execute.
  function modelCallsFakeRead() {
    mocks.generateText.mockImplementation(async (args: { tools?: Record<string, Callable> }) => {
      await args.tools?.fake_read.execute({ q: "weekly revenue" }, { toolCallId: "c1", messages: [] });
      return { text: "Plan: look up the weekly revenue, then summarize it.", finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined };
    });
  }

  it("records the model's text and the tool call it would make, and executes nothing", async () => {
    installFakeTool();
    modelCallsFakeRead();
    mocks.dueRows = [workflow(1, { mode: "observe", policyHash: await currentAutopilotPolicyHash() })];

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(await res.json()).toMatchObject({ ran: 1, results: [{ id: "wf-1", status: "success" }] });

    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(toolExecute).not.toHaveBeenCalled();
    expect(lastRun()).toMatchObject({
      status: "success",
      mode: "observe",
      summary: "Plan: look up the weekly revenue, then summarize it.",
      toolCalls: [{ toolName: "fake_read", input: { q: "weekly revenue" } }],
    });
  });

  it("leaves no chat behind, but records the usage it cost", async () => {
    mocks.dueRows = [workflow(1, { mode: "observe", policyHash: null })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.saveMessage).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner-1", chatId: undefined }));
    expect(lastRun()).toMatchObject({ status: "success", mode: "observe", summary: MODEL_TEXT });
  });

  it("is a dry run under the policy in force, so a changed policy does not refuse it", async () => {
    installFakeTool();
    mocks.dueRows = [workflow(1, { mode: "observe", policyHash: null })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(lastRun()).toMatchObject({ status: "success", mode: "observe" });
  });

  it("runs the tool for real once the workflow is active", async () => {
    installFakeTool();
    toolExecute.mockResolvedValue({ found: true });
    modelCallsFakeRead();
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: await currentAutopilotPolicyHash() })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(toolExecute).toHaveBeenCalledTimes(1);
    expect(toolExecute).toHaveBeenCalledWith({ q: "weekly revenue" });
    expect(lastRun()).toMatchObject({
      status: "success",
      mode: "active",
      toolCalls: [{ toolName: "fake_read", input: { q: "weekly revenue" } }],
    });
    expect(mocks.createChat).toHaveBeenCalledTimes(1);
  });
});

describe("autopilot cron: loop guards record their code on the run", () => {
  type Step = { text: string; toolCalls: { toolName: string; input: unknown }[]; content: { type: string }[] };
  const emptyStep: Step = { text: "", toolCalls: [], content: [] };
  const callStep = (input: unknown, failed = false): Step => ({
    text: "",
    toolCalls: [{ toolName: "fake_read", input }],
    content: [{ type: failed ? "tool-error" : "tool-result" }],
  });

  // Stands in for the SDK loop: after each step it calls onStepFinish, then the stop conditions.
  function modelTakes(steps: Step[]) {
    mocks.generateText.mockImplementation(
      async (args: {
        stopWhen: Array<(options: { steps: Step[] }) => boolean | PromiseLike<boolean>>;
        onStepFinish: (step: Step) => void;
      }) => {
        const taken: Step[] = [];
        for (const step of steps) {
          taken.push(step);
          args.onStepFinish(step);
          const stops = await Promise.all(args.stopWhen.map((condition) => condition({ steps: taken })));
          if (stops.some(Boolean)) break;
        }
        return { text: "", finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined };
      },
    );
  }

  const cases: Array<[string, string, Step[]]> = [
    ["3 empty steps", "empty_steps", [emptyStep, emptyStep, emptyStep, emptyStep]],
    ["the same tool and arguments 3 times", "repeated_steps", [callStep({ q: "a" }), callStep({ q: "a" }), callStep({ q: "a" }), callStep({ q: "a" })]],
    ["3 failures in a row", "tool_failures", [callStep({ q: "a" }, true), callStep({ q: "b" }, true), callStep({ q: "c" }, true), callStep({ q: "d" }, true)]],
  ];

  it.each(cases)("%s: the run stops, is failed, and records %s with a readable message", async (_label, code, steps) => {
    installFakeTool();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    modelTakes(steps);
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: await currentAutopilotPolicyHash() })];

    const res = await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(await res.json()).toMatchObject({ results: [{ id: "wf-1", status: "failed" }] });

    expect(lastRun()).toMatchObject({
      status: "failed",
      mode: "active",
      reasonCode: code,
      summary: buildLoopGuardMessage(code as "empty_steps"),
    });
    expect(lastRun().errorMessage).toBe(lastRun().summary);
    expect(lastRun().summary).not.toMatch(/Error|undefined/);
  });

  it("does not stop a run that makes progress", async () => {
    installFakeTool();
    mocks.generateText.mockImplementation(
      async (args: { stopWhen: Array<(options: { steps: Step[] }) => boolean | PromiseLike<boolean>> }) => {
        const taken = [callStep({ q: "a" }), callStep({ q: "b" }), callStep({ q: "c" })];
        for (let n = 1; n <= taken.length; n++) {
          const stops = await Promise.all(args.stopWhen.map((condition) => condition({ steps: taken.slice(0, n) })));
          expect(stops.some(Boolean)).toBe(false);
        }
        return { text: MODEL_TEXT, finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined };
      },
    );
    mocks.dueRows = [workflow(1, { mode: "active", policyHash: await currentAutopilotPolicyHash() })];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(lastRun()).toMatchObject({ status: "success", summary: MODEL_TEXT });
  });

  it("records empty_response when a model with no tools returns nothing", async () => {
    mocks.generateText.mockResolvedValue({ text: "   ", finishReason: "stop", steps: [], totalUsage: {}, providerMetadata: undefined });
    mocks.dueRows = [workflow(1)];

    await GET(cronRequest("GET", `Bearer ${SECRET}`));

    expect(lastRun()).toMatchObject({ status: "failed", reasonCode: "empty_response", summary: "The model returned an empty response." });
  });
});

describe("autopilot cron: a database behind the code", () => {
  const authorized = (method: "GET" | "POST") => cronRequest(method, `Bearer ${SECRET}`);

  it.each(["GET", "POST"] as const)(
    "%s answers 503 naming the migration file, logs it, and calls no model, when an Autopilot column is missing",
    async (method) => {
      mocks.dueQueryError = missingColumnError("autopilot_workflow", "policyHash");
      const handler = method === "GET" ? GET : POST;

      const res = await handler(authorized(method));

      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body).toMatchObject({ code: "autopilot_schema_outdated", migration: AUTOPILOT_MIGRATION_FILE });
      expect(body.migration).toMatch(/^src\/db\/migrations\/.+\.sql$/);
      expect(body.error).toContain(AUTOPILOT_MIGRATION_FILE);

      expect(mocks.generateText).not.toHaveBeenCalled();
      expect(mocks.createChat).not.toHaveBeenCalled();
      expect(mocks.createAutopilotRun).not.toHaveBeenCalled();

      // One log line, with the file to run, the error class and the SQLSTATE; no SQL, no params.
      expect(console.error).toHaveBeenCalledTimes(1);
      const line = vi.mocked(console.error).mock.calls[0][0] as string;
      expect(JSON.parse(line)).toEqual({
        event: "autopilot.schema.outdated",
        migration: AUTOPILOT_MIGRATION_FILE,
        errorName: expect.any(String),
        errorCode: "42703",
      });
      expect(line).not.toContain("select");
      expect(line).not.toContain("wf-1");
    },
  );

  it("still answers 401 first: an unauthenticated caller learns nothing about the schema", async () => {
    mocks.dueQueryError = missingColumnError();

    const res = await GET(cronRequest("GET"));

    expect(res.status).toBe(401);
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not hide another database error: it is thrown again", async () => {
    mocks.dueQueryError = postgresError("57P01", "connection terminated");

    await expect(GET(authorized("GET"))).rejects.toThrow("connection terminated");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not blame the Autopilot migration for a missing column of another table", async () => {
    mocks.dueQueryError = missingColumnError("chat", "title");

    await expect(GET(authorized("GET"))).rejects.toThrow();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("names the migration in the log when a write fails later on a missing column, and still answers 200", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.createAutopilotRun.mockRejectedValue(missingColumnError("autopilot_run", "reasonCode"));

    const res = await GET(authorized("GET"));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ results: [{ id: "wf-1", status: "failed" }] });
    const lines = vi.mocked(console.error).mock.calls.map((call) => JSON.parse(call[0] as string));
    expect(lines).toEqual([
      {
        event: "autopilot.cron.run_record_failed",
        workflowId: "wf-1",
        migration: AUTOPILOT_MIGRATION_FILE,
        errorName: expect.any(String),
        errorCode: "42703",
      },
    ]);
  });
});

describe("autopilot cron: a workflow runs only on its schedule", () => {
  // A check in the night of Thursday 24 December 2026.
  const NOW = new Date("2026-12-24T00:20:00Z");
  const runCron = () => GET(cronRequest("GET", `Bearer ${SECRET}`));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["weekly", "0 0 * * 1", "2026-12-21T00:00:00Z", "2026-12-28T00:00:00.000Z"],
    ["monthly", "0 0 1 * *", "2026-12-01T00:00:00Z", "2027-01-01T00:00:00.000Z"],
    ["daily", "0 0 * * *", "2026-12-24T00:00:00Z", "2026-12-25T00:00:00.000Z"],
  ])("a due %s workflow runs, then waits for its next date", async (_name, cronExpression, nextRunAt, expected) => {
    mocks.dueRows = [workflow(1, { cronExpression, nextRunAt: new Date(nextRunAt) })];

    expect(await (await runCron()).json()).toMatchObject({ ran: 1 });

    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls[0]).toEqual([
      "wf-1",
      "owner-1",
      { nextRunAt: new Date(expected) },
    ]);
  });

  it.each([
    ["weekly", "0 0 * * 1", "2026-12-28T00:00:00.000Z"],
    ["monthly", "0 0 1 * *", "2027-01-01T00:00:00.000Z"],
  ])("a %s workflow saved with the old one-hour date is rescheduled, not run", async (_name, cronExpression, expected) => {
    mocks.dueRows = [workflow(1, { cronExpression, nextRunAt: new Date("2026-12-23T01:20:07.123Z") })];

    expect(await (await runCron()).json()).toMatchObject({ ran: 0, skipped: 1 });

    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.createAutopilotRun).not.toHaveBeenCalled();
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls).toEqual([
      ["wf-1", "owner-1", { nextRunAt: new Date(expected) }],
    ]);
  });

  it.each([
    ["every hour", "0 * * * *", "2026-12-24T01:00:00.000Z"],
    ["every day", "0 9 * * *", "2026-12-24T09:00:00.000Z"],
  ])("a workflow set for %s and three days late runs once, not once per missed time", async (_name, cronExpression, next) => {
    mocks.dueRows = [workflow(1, { cronExpression, nextRunAt: new Date("2026-12-21T09:00:00Z") })];

    expect(await (await runCron()).json()).toMatchObject({ ran: 1 });

    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    // The next date is after this pass, so the late ones are dropped. The claim uses the pass's own time.
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2]).toEqual({ nextRunAt: new Date(next) });
    expect(mocks.claimedAt.mock.calls).toEqual([[NOW]]);
  });

  it("an old one-hour date still runs when a scheduled time has passed since", async () => {
    // Wednesdays at 9:00: the 23rd at 9:00 falls between the stored date and this check.
    mocks.dueRows = [workflow(1, { cronExpression: "0 9 * * 3", nextRunAt: new Date("2026-12-23T01:20:07.123Z") })];

    expect(await (await runCron()).json()).toMatchObject({ ran: 1 });
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2]).toEqual({
      nextRunAt: new Date("2026-12-30T09:00:00Z"),
    });
  });

  it("a stored schedule that never fires is not run and stops being due", async () => {
    mocks.dueRows = [workflow(1, { cronExpression: "0 99 * * *", nextRunAt: new Date("2026-12-23T01:20:00Z") })];

    expect(await (await runCron()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls).toEqual([["wf-1", "owner-1", { nextRunAt: null }]]);
  });

  it("a time in the hour skipped by the change to summer time runs that week", async () => {
    vi.setSystemTime(new Date("2027-03-29T00:20:00Z"));
    // Sundays at 2:30 in Brussels: on 28 March 2027 that is 3:30, 01:30 UTC.
    mocks.dueRows = [
      workflow(1, {
        cronExpression: "30 2 * * 0",
        timezone: "Europe/Brussels",
        nextRunAt: new Date("2027-03-28T01:30:00Z"),
      }),
    ];

    expect(await (await runCron()).json()).toMatchObject({ ran: 1 });
    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2]).toEqual({
      nextRunAt: new Date("2027-04-04T00:30:00Z"),
    });
  });

  it("a next date cron-parser cannot find is logged and looked for again, without another run", async () => {
    // cron-parser 5.10 gives up on this valid schedule until late March. Its real loop limit takes
    // seconds of CPU to reach, so the failure is simulated on the same dates.
    const parse = CronExpressionParser.parse.bind(CronExpressionParser);
    const parser = vi.spyOn(CronExpressionParser, "parse").mockImplementation((expression, options) => {
      const after = new Date(options?.currentDate as Date);
      if (options?.tz === "Australia/Lord_Howe" && after < new Date("2029-03-31T19:00:00Z")) {
        throw new Error("Invalid expression, loop limit exceeded");
      }
      return parse(expression, options);
    });
    const due = { cronExpression: "0 9 1 * *", timezone: "Australia/Lord_Howe" };
    const savedDate = () => mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2].nextRunAt as Date;

    vi.setSystemTime(new Date("2029-03-01T00:20:00Z"));
    mocks.dueRows = [workflow(1, { ...due, nextRunAt: new Date("2029-02-28T22:00:00Z") })];
    expect(await (await runCron()).json()).toMatchObject({ ran: 1 });
    const recheck = savedDate();
    expect(recheck).toEqual(new Date("2029-03-01T00:20:00.001Z"));
    expect(vi.mocked(console.error).mock.calls.join()).toContain("autopilot.schedule.next_date_failed");

    // The next day the date is still unknown: no model call, and the workflow stays selectable.
    vi.clearAllMocks();
    vi.setSystemTime(new Date("2029-03-02T00:20:00Z"));
    mocks.dueRows = [workflow(1, { ...due, nextRunAt: recheck })];
    expect(await (await runCron()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(savedDate()).toEqual(new Date("2029-03-02T00:20:00.001Z"));

    // Once the parser answers again, the real date is back.
    vi.clearAllMocks();
    vi.setSystemTime(new Date("2029-03-31T21:20:00Z"));
    mocks.dueRows = [workflow(1, { ...due, nextRunAt: new Date("2029-03-31T00:20:00.001Z") })];
    expect(await (await runCron()).json()).toMatchObject({ ran: 0, skipped: 1 });
    expect(savedDate()).toEqual(new Date("2029-03-31T22:30:00Z"));
    parser.mockRestore();
  });
});

describe("autopilot cron: alerts", () => {
  it("tells each owner how their run ended", async () => {
    mocks.dueRows = [workflow(1), workflow(2)];
    mocks.checkTokenBudget.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false, reason: "limit" });
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(mocks.scheduleAlert.mock.calls.map(([userId, alert]) => [userId, alert.title, alert.url])).toEqual([
      ["owner-1", '"{name}" is done', "/agent?chat=chat-for-owner-1"],
      ["owner-2", '"{name}" failed', "/autopilot"],
    ]);
  });

  it("says nothing of a workflow that did not run", async () => {
    mocks.dueRows = [workflow(1)];
    mocks.updateAutopilotWorkflowByUserId.mockResolvedValueOnce(null);
    await GET(cronRequest("GET", `Bearer ${SECRET}`));
    expect(mocks.scheduleAlert).not.toHaveBeenCalled();
  });
});
