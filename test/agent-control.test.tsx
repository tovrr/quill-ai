import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  findKey: vi.fn(),
  recordAction: vi.fn(),
  limit: vi.fn(),
  control: vi.fn(),
  create: vi.fn(),
  read: vi.fn(),
  expire: vi.fn(),
  answer: vi.fn(),
  update: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/agent/api-key", () => ({ findAgentKey: mocks.findKey }));
vi.mock("@/lib/agent/action-log", async (original) => ({
  ...(await original<typeof import("@/lib/agent/action-log")>()),
  recordAction: mocks.recordAction,
}));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.limit }));
vi.mock("@/lib/data/agent-control", () => ({
  getAgentControl: mocks.control,
  createAgentRequest: mocks.create,
  readAgentRequest: mocks.read,
  expireAgentRequest: mocks.expire,
  answerAgentRequest: mocks.answer,
  updateAgentControl: mocks.update,
}));

import { POST as check } from "@/app/api/agent/check/route";
import { GET as poll } from "@/app/api/agent/check/[id]/route";
import { POST as answer } from "@/app/api/me/agent-requests/[id]/route";
import { PATCH as change } from "@/app/api/me/agents/[id]/route";
import { AgentCard, AgentRequestCard } from "@/components/approvals/AgentApprovals";
import { agentRules, decide } from "@/lib/agent/control";

const json = (body: unknown) => new Request("https://nirlo.app/x", { method: "POST", body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "r1" }) };
const push = { agent: "claude-code", tool: "Bash", sessionId: "s1", risks: ["push"], lines: ["git push"] };
const row = { id: "r1", userId: "u1", sessionId: "s1", tool: "Bash", risks: ["push"], lines: ["git push"], status: "pending", stopped: false, expiresAt: new Date(Date.now() + 60_000) };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "u1" } });
  mocks.findKey.mockResolvedValue({ id: "k1", userId: "u1" });
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.create.mockResolvedValue("r1");
});

describe("the rules", () => {
  it("ask when nothing was chosen, or for a value not known", () => {
    expect(agentRules(undefined)).toEqual({ push: "ask", delete: "ask", deploy: "ask" });
    expect(agentRules({ push: "always", delete: "sometimes" })).toEqual({ push: "always", delete: "ask", deploy: "ask" });
  });

  it("give the strictest answer, and a stop comes first", () => {
    const rules = { push: "always", delete: "never" };
    expect(decide(undefined, [])).toBe("pass");
    expect(decide({ rules, stoppedAt: null }, ["push"])).toBe("pass");
    expect(decide({ rules, stoppedAt: null }, ["push", "deploy"])).toBe("ask");
    expect(decide({ rules, stoppedAt: null }, ["push", "deploy", "delete"])).toBe("refused");
    expect(decide({ rules, stoppedAt: new Date() }, [])).toBe("stopped");
  });
});

describe("POST /api/agent/check", () => {
  it("lets an ordinary action follow the agent's own rules, and writes nothing", async () => {
    expect(await (await check(json({ agent: "claude-code", tool: "Edit" }))).json()).toEqual({ decision: "pass" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.recordAction).not.toHaveBeenCalled();
  });

  it("makes a request for the owner of the key, with its secrets masked", async () => {
    const response = await check(json({ ...push, userId: "u2", lines: ["TOKEN=abc123secret git push", "docker login -u ana -p Hunter ghcr.io && git push"] }));
    expect(await response.json()).toEqual({ decision: "ask", id: "r1" });
    const saved = mocks.create.mock.calls[0][0];
    expect(saved).toMatchObject({ keyId: "k1", userId: "u1", risks: ["push"] });
    expect(saved.lines[0]).toContain("git push");
    expect(saved.lines[0]).not.toContain("abc123secret");
    expect(saved.lines[1]).toBe("docker login -u ana -p [redacted] ghcr.io && git push");
  });

  it("refuses, and logs it, when the agent is stopped or asks too often", async () => {
    mocks.control.mockResolvedValue({ rules: {}, stoppedAt: new Date() });
    expect(await (await check(json({ agent: "claude-code", tool: "Edit" }))).json()).toEqual({ decision: "stopped" });
    mocks.control.mockResolvedValue(undefined);
    mocks.limit.mockResolvedValueOnce({ allowed: false });
    expect(await (await check(json(push))).json()).toEqual({ decision: "refused" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.recordAction.mock.calls.map(([entry]) => entry.status)).toEqual(["denied", "denied"]);
  });

  it("refuses an unknown key, and a risk without its command", async () => {
    expect((await check(json({ ...push, lines: [] }))).status).toBe(422);
    mocks.findKey.mockResolvedValue(null);
    expect((await check(json(push))).status).toBe(401);
  });
});

describe("GET /api/agent/check/[id]", () => {
  const status = async () => ((await (await poll(new Request("https://nirlo.app/x"), params)).json()) as { status: string }).status;

  it("gives the answer, and a stop comes before an approval", async () => {
    mocks.read.mockResolvedValue(row);
    expect(await status()).toBe("pending");
    mocks.read.mockResolvedValue({ ...row, status: "approved" });
    expect(await status()).toBe("approved");
    mocks.read.mockResolvedValue({ ...row, status: "approved", stopped: true });
    expect(await status()).toBe("stopped");
    expect(mocks.read).toHaveBeenCalledWith("r1", "k1");
  });

  it("closes a request that is too old, and logs it once", async () => {
    mocks.read.mockResolvedValue({ ...row, expiresAt: new Date(Date.now() - 1) });
    mocks.expire.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect([await status(), await status()]).toEqual(["expired", "expired"]);
    expect(mocks.recordAction).toHaveBeenCalledTimes(1);
  });
});

describe("the owner's answer and changes", () => {
  it("saves and logs the answer, for the signed-in user only", async () => {
    mocks.answer.mockResolvedValue(row);
    expect((await answer(json({ approved: true }), params)).status).toBe(200);
    expect(mocks.answer).toHaveBeenCalledWith("r1", "u1", true);
    expect(mocks.recordAction).toHaveBeenCalledWith(expect.objectContaining({ status: "approved", source: "claude-code" }));
  });

  it("says when the request is closed, and logs nothing", async () => {
    mocks.answer.mockResolvedValue(null);
    expect((await answer(json({ approved: true }), params)).status).toBe(409);
    expect(mocks.recordAction).not.toHaveBeenCalled();
  });

  it("needs a session: an agent key cannot approve, resume or change a rule", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await answer(json({ approved: true }), params)).status).toBe(401);
    expect((await change(json({ stopped: false }), params)).status).toBe(401);
    expect(mocks.answer).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("stops an agent, and refuses a rule it does not know or another user's agent", async () => {
    mocks.update.mockResolvedValue(true);
    expect((await change(json({ stopped: true }), params)).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith("r1", "u1", { stopped: true });
    expect((await change(json({ rules: { push: "free", delete: "ask", deploy: "ask" } }), params)).status).toBe(422);
    mocks.update.mockResolvedValue(false);
    expect((await change(json({ stopped: true }), params)).status).toBe(404);
  });
});

describe("the cards of the Approvals page", () => {
  it("show the command with its two answers", () => {
    const request = { id: "r1", agentName: "My laptop", tool: "Bash", risks: ["push" as const, "delete" as const], lines: ["rm <a>", "git push"], expiresAt: row.expiresAt.toISOString() };
    const html = renderToStaticMarkup(<AgentRequestCard request={request} busy={false} onAnswer={() => {}} />);
    for (const text of ["My laptop", "Send code (git push) + Delete files or data", "rm &lt;a&gt;\ngit push", "Deny", "Approve"]) expect(html).toContain(text);
  });

  it("offer Stop to an agent that works, and Resume to one that is stopped", () => {
    const agent = { id: "k1", name: "My laptop", lastUsedAt: null, stopped: false, rules: agentRules({}) };
    const card = (stopped: boolean) => renderToStaticMarkup(<AgentCard agent={{ ...agent, stopped }} busy={false} onChange={() => {}} />);
    expect(card(false)).toContain(">Stop</button>");
    expect(card(false)).not.toContain("Its next action will be refused");
    expect(card(true)).toContain(">Resume</button>");
    expect(card(true)).toContain("Its next action will be refused");
  });
});
