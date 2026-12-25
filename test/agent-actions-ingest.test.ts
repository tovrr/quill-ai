import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findKey: vi.fn(),
  set: vi.fn(),
  recordAction: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("drizzle-orm", async (original) => ({ ...(await original<object>()), eq: (_column: unknown, value: unknown) => value }));
vi.mock("@/db", () => ({
  db: {
    query: { userApiKeys: { findFirst: mocks.findKey } },
    update: () => ({ set: (values: unknown) => ({ where: async () => mocks.set(values) }) }),
  },
}));
vi.mock("@/lib/agent/action-log", () => ({ recordAction: mocks.recordAction }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));

import { POST } from "@/app/api/agent/actions/route";

const action = { agent: "claude-code", tool: "Bash", status: "executed", sessionId: "s1", durationMs: 5, command: "git status" };
const send = (body: unknown, key: string | null = "qak_test") =>
  POST(
    new Request("https://nirlo.app/api/agent/actions", {
      method: "POST",
      headers: key ? { authorization: `Bearer ${key}` } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  const known = createHash("sha256").update("qak_test").digest("hex");
  mocks.findKey.mockImplementation(async ({ where }: { where: string }) =>
    where === known ? { id: "k1", userId: "u1", lastUsedAt: null } : undefined,
  );
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 60 });
  mocks.recordAction.mockResolvedValue("row1");
});

describe("POST /api/agent/actions", () => {
  it("logs the action for the owner of the key", async () => {
    expect((await send({ ...action, userId: "u2", content: "a file" })).status).toBe(201);
    expect(mocks.recordAction).toHaveBeenCalledWith({
      userId: "u1",
      source: "claude-code",
      requestId: "s1",
      action: "Bash",
      status: "executed",
      argsMasked: { command: "git status" },
      durationMs: 5,
    });
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "agent-actions:u1", max: 1000 }));
    expect(mocks.set).toHaveBeenCalledTimes(1);
  });

  it("logs the action a stopped agent was refused", async () => {
    expect((await send({ ...action, status: "denied" })).status).toBe(201);
    expect(mocks.recordAction).toHaveBeenCalledWith(expect.objectContaining({ status: "denied", argsMasked: { command: "git status" } }));
  });

  it("does not write the last use again within five minutes", async () => {
    mocks.findKey.mockResolvedValue({ id: "k1", userId: "u1", lastUsedAt: new Date() });
    expect((await send(action)).status).toBe(201);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it.each([
    ["no key", action, null, 401],
    ["an unknown or revoked key", action, "qak_other", 401],
    ["a text that is not JSON", "{", "qak_test", 400],
    ["another agent", { ...action, agent: "other" }, "qak_test", 422],
    ["a status it cannot claim", { ...action, status: "approved" }, "qak_test", 422],
    ["a report too large", { ...action, content: "x".repeat(9000) }, "qak_test", 413],
  ])("refuses %s", async (_name, body, key, status) => {
    expect((await send(body, key)).status).toBe(status);
    expect(mocks.recordAction).not.toHaveBeenCalled();
  });

  it("stops at the daily limit", async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 90 });
    const response = await send(action);
    expect([response.status, response.headers.get("retry-after")]).toEqual([429, "90"]);
    expect(mocks.recordAction).not.toHaveBeenCalled();
  });

  it("says so when the action could not be saved", async () => {
    mocks.recordAction.mockResolvedValue(null);
    expect((await send(action)).status).toBe(503);
  });
});
