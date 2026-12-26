import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createAutopilotWorkflow: vi.fn(),
  getAutopilotWorkflowById: vi.fn(),
  getAutopilotWorkflowsByUserId: vi.fn(),
  updateAutopilotWorkflowByUserId: vi.fn(),
  deleteAutopilotWorkflowByUserId: vi.fn(),
  activateAutopilotWorkflowByUserId: vi.fn(),
  resolveUserEntitlements: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createAutopilotWorkflow: mocks.createAutopilotWorkflow,
  getAutopilotWorkflowById: mocks.getAutopilotWorkflowById,
  getAutopilotWorkflowsByUserId: mocks.getAutopilotWorkflowsByUserId,
  updateAutopilotWorkflowByUserId: mocks.updateAutopilotWorkflowByUserId,
  deleteAutopilotWorkflowByUserId: mocks.deleteAutopilotWorkflowByUserId,
  activateAutopilotWorkflowByUserId: mocks.activateAutopilotWorkflowByUserId,
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
// The tool policy loads the registry; its tool modules are never called here.
vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { GET, POST } from "@/app/api/autopilot/workflows/route";
import { DELETE, PATCH } from "@/app/api/autopilot/workflows/[workflowId]/route";
import { NO_TOOLS_POLICY_HASH, currentAutopilotPolicyHash } from "@/lib/autopilot/tool-policy";
import { AUTOPILOT_MIGRATION_FILE } from "@/lib/autopilot/schema-guard";
import { FR } from "@/lib/i18n/fr";
import { systemText } from "@/lib/i18n/system-texts";
import { missingColumnError, postgresError } from "./helpers/db-errors";

const OWNER = "owner-1";

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/autopilot/workflows", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const patch = (body: unknown) => PATCH(json("PATCH", body), { params: Promise.resolve({ workflowId: "wf-1" }) });

const existing = (overrides: Record<string, unknown> = {}) => ({
  id: "wf-1",
  userId: OWNER,
  mode: "observe",
  status: "active",
  cronExpression: "0 0 * * 1",
  timezone: "UTC",
  policyHash: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getSession.mockResolvedValue({ user: { id: OWNER } });
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false });
  mocks.createAutopilotWorkflow.mockImplementation(async (input: Record<string, unknown>) => ({ id: "wf-new", ...input }));
  mocks.getAutopilotWorkflowById.mockResolvedValue(existing());
  mocks.updateAutopilotWorkflowByUserId.mockImplementation(async (_id: string, _owner: string, updates: object) => ({
    ...existing(),
    ...updates,
  }));
  mocks.activateAutopilotWorkflowByUserId.mockImplementation(async (_id: string, _owner: string, updates: object) => ({
    ...existing(),
    ...updates,
    status: "active",
  }));
});

describe("POST /api/autopilot/workflows", () => {
  it("creates the workflow in observe mode, under the tool policy in force", async () => {
    const res = await POST(json("POST", { name: "Digest", prompt: "Summarize the news", cronExpression: "0 8 * * *" }));

    expect(res.status).toBe(201);
    expect(mocks.createAutopilotWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ userId: OWNER, mode: "observe", policyHash: NO_TOOLS_POLICY_HASH }),
      3,
    );
    expect((await res.json()).workflow).toMatchObject({ mode: "observe" });
  });

  it("does not let the request choose the mode", async () => {
    await POST(json("POST", { name: "Digest", prompt: "Summarize", cronExpression: "0 8 * * *", mode: "active" }));

    expect(mocks.createAutopilotWorkflow).toHaveBeenCalledWith(expect.objectContaining({ mode: "observe" }), 3);
  });
});

describe("the limit on active workflows", () => {
  const create = () => POST(json("POST", { name: "Digest", prompt: "Summarize", cronExpression: "0 8 * * *" }));
  const refusal = (n: number) => `You can have up to ${n} active workflows. Pause or delete one to start another.`;

  // Both writes check the limit themselves, and answer null when it refuses (autopilot-active-limit.test.ts).
  it.each([
    ["Free", false, 3],
    ["Pro", true, 10],
  ])("%s: creating and resuming are held to the plan, and a refusal says its limit", async (_plan, canUsePaidModes, limit) => {
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes });
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ status: "paused" }));

    expect((await create()).status).toBe(201);
    expect((await patch({ status: "active" })).status).toBe(200);
    expect(mocks.createAutopilotWorkflow.mock.calls[0][1]).toBe(limit);
    expect(mocks.activateAutopilotWorkflowByUserId.mock.calls[0][3]).toBe(limit);

    mocks.createAutopilotWorkflow.mockResolvedValue(null);
    mocks.activateAutopilotWorkflowByUserId.mockResolvedValue(null);
    for (const res of [await create(), await patch({ status: "active" })]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: refusal(limit) });
    }
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
  });

  it("a workflow deleted while it was being resumed is not found, rather than over the limit", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValueOnce(existing({ status: "paused" })).mockResolvedValueOnce(undefined);
    mocks.activateAutopilotWorkflowByUserId.mockResolvedValue(null);
    expect((await patch({ status: "active" })).status).toBe(404);
  });

  it("does not read the limit to edit, turn on, pause or delete", async () => {
    mocks.deleteAutopilotWorkflowByUserId.mockResolvedValue({ id: "wf-1" });

    for (const body of [{ name: "New name" }, { mode: "active" }, { status: "paused" }]) {
      expect((await patch(body)).status).toBe(200);
    }
    const res = await DELETE(json("DELETE", {}), { params: Promise.resolve({ workflowId: "wf-1" }) });
    expect(res.status).toBe(200);
    expect(mocks.resolveUserEntitlements).not.toHaveBeenCalled();
  });

  it("the refusal is shown in French", () => {
    expect(systemText(FR, refusal(3))).toContain("jusqu’à 3 workflows actifs");
  });
});

describe("PATCH /api/autopilot/workflows/[id]: the owner's approval", () => {
  it("switching observe to active approves the policy in force", async () => {
    const res = await patch({ mode: "active" });

    expect(res.status).toBe(200);
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, {
      mode: "active",
      policyHash: await currentAutopilotPolicyHash(),
    });
  });

  it("setting active on a workflow that is already active changes nothing", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active" }));

    await patch({ mode: "active" });

    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, { mode: "active" });
  });

  it("switching back to observe keeps the stored hash", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active", policyHash: "approved-earlier" }));

    await patch({ mode: "observe" });

    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, { mode: "observe" });
  });

  it("pausing and resuming do not approve anything", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active", policyHash: "approved-earlier" }));

    await patch({ status: "paused" });
    await patch({ status: "active" });

    expect(mocks.updateAutopilotWorkflowByUserId.mock.calls).toEqual([["wf-1", OWNER, { status: "paused" }]]);
    expect(mocks.activateAutopilotWorkflowByUserId.mock.calls).toEqual([["wf-1", OWNER, {}, 3]]);
  });

  it("approvePolicy re-approves a refused workflow without changing its mode", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active", policyHash: "approved-earlier" }));

    const res = await patch({ approvePolicy: true });

    expect(res.status).toBe(200);
    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, {
      policyHash: await currentAutopilotPolicyHash(),
    });
  });

  it("approving after a refused run also clears the refusal, and only then", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active", lastRunStatus: "refused" }));

    await patch({ approvePolicy: true });

    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, {
      policyHash: await currentAutopilotPolicyHash(),
      lastRunStatus: null,
    });

    mocks.updateAutopilotWorkflowByUserId.mockClear();
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ mode: "active", lastRunStatus: "failed" }));

    await patch({ approvePolicy: true });

    expect(mocks.updateAutopilotWorkflowByUserId).toHaveBeenCalledWith("wf-1", OWNER, {
      policyHash: await currentAutopilotPolicyHash(),
    });
  });

  it("rejects a mode that does not exist, and an approvePolicy that is not true", async () => {
    expect((await patch({ mode: "turbo" })).status).toBe(400);
    expect((await patch({ approvePolicy: false })).status).toBe(400);
    expect((await patch({ approvePolicy: "yes" })).status).toBe(400);
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
  });

  it("does not let another user approve a workflow", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(existing({ userId: "someone-else" }));

    expect((await patch({ mode: "active" })).status).toBe(404);
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
  });
});

describe("the next run follows the schedule", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T09:00:00Z")); // a Thursday
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const saved = () => mocks.updateAutopilotWorkflowByUserId.mock.calls[0][2];

  it("a changed schedule or timezone moves the next run", async () => {
    await patch({ cronExpression: "0 9 1 * *" });
    expect(saved()).toEqual({ cronExpression: "0 9 1 * *", nextRunAt: new Date("2027-01-01T09:00:00Z") });

    mocks.updateAutopilotWorkflowByUserId.mockClear();
    await patch({ timezone: "Europe/Brussels" });
    expect(saved()).toEqual({ timezone: "Europe/Brussels", nextRunAt: new Date("2026-12-27T23:00:00Z") });
  });

  it("the same schedule sent again leaves the next run alone", async () => {
    await patch({ name: "New name", cronExpression: "0 0 * * 1", timezone: "UTC" });
    expect(saved()).not.toHaveProperty("nextRunAt");
  });

  it("resuming a paused workflow waits for its next scheduled day", async () => {
    mocks.getAutopilotWorkflowById.mockResolvedValue(
      existing({ status: "paused", nextRunAt: new Date("2026-11-02T00:00:00Z") }),
    );
    await patch({ status: "active" });
    expect(mocks.activateAutopilotWorkflowByUserId.mock.calls[0][2]).toEqual({ nextRunAt: new Date("2026-12-28T00:00:00Z") });
  });

  it.each(["0 99 * * *", "0 0 30 2 *"])("refuses %s, which never fires", async (cronExpression) => {
    expect((await patch({ cronExpression })).status).toBe(400);
    expect((await POST(json("POST", { name: "Digest", prompt: "Summarize", cronExpression }))).status).toBe(400);
    expect(mocks.updateAutopilotWorkflowByUserId).not.toHaveBeenCalled();
    expect(mocks.createAutopilotWorkflow).not.toHaveBeenCalled();
  });
});

describe("a database behind the code (an Autopilot column is missing)", () => {
  const validPost = () => POST(json("POST", { name: "Digest", prompt: "Summarize the news", cronExpression: "0 8 * * *" }));
  const remove = () => DELETE(json("DELETE", undefined), { params: Promise.resolve({ workflowId: "wf-1" }) });

  // Each case: the call, and how to make its first database query fail with a given error.
  const calls: [string, () => Promise<Response>, (err: Error) => void][] = [
    ["GET /workflows", () => GET(), (err) => mocks.getAutopilotWorkflowsByUserId.mockRejectedValue(err)],
    ["POST /workflows", validPost, (err) => mocks.createAutopilotWorkflow.mockRejectedValue(err)],
    ["PATCH /workflows/[id]", () => patch({ status: "paused" }), (err) => mocks.getAutopilotWorkflowById.mockRejectedValue(err)],
    ["DELETE /workflows/[id]", remove, (err) => mocks.deleteAutopilotWorkflowByUserId.mockRejectedValue(err)],
  ];

  it.each(calls)("%s answers 503 naming the migration file, and logs it once", async (_name, call, failWith) => {
    failWith(missingColumnError());

    const res = await call();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: "autopilot_schema_outdated",
      migration: AUTOPILOT_MIGRATION_FILE,
      error: expect.stringContaining(AUTOPILOT_MIGRATION_FILE),
    });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0] as string)).toMatchObject({
      event: "autopilot.schema.outdated",
      migration: AUTOPILOT_MIGRATION_FILE,
      errorCode: "42703",
    });
  });

  it.each(calls)("%s does not hide another database error", async (_name, call, failWith) => {
    failWith(postgresError("57P01", "connection terminated"));

    await expect(call()).rejects.toThrow("connection terminated");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not blame the Autopilot migration for a missing column of another table", async () => {
    mocks.getAutopilotWorkflowsByUserId.mockRejectedValue(missingColumnError("chat", "title"));

    await expect(GET()).rejects.toThrow();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("still answers 401 before touching the database", async () => {
    mocks.getSession.mockResolvedValue(null);
    mocks.getAutopilotWorkflowsByUserId.mockRejectedValue(missingColumnError());

    expect((await GET()).status).toBe(401);
    expect(mocks.getAutopilotWorkflowsByUserId).not.toHaveBeenCalled();
  });
});
