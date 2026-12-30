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
  waiting: vi.fn(),
  isPro: vi.fn(),
  scheduleAlert: vi.fn(),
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
  hasWaitingRequest: mocks.waiting,
}));
vi.mock("@/lib/push/alerts", async (original) => ({
  ...(await original<typeof import("@/lib/push/alerts")>()),
  scheduleAlert: mocks.scheduleAlert,
}));
vi.mock("@/lib/agent/control-access", () => ({ canControlAgents: mocks.isPro }));

import { POST as check } from "@/app/api/agent/check/route";
import { GET as poll } from "@/app/api/agent/check/[id]/route";
import { POST as answer } from "@/app/api/me/agent-requests/[id]/route";
import { PATCH as change } from "@/app/api/me/agents/[id]/route";
import { AgentCard, AgentList, AgentRequestCard } from "@/components/approvals/AgentApprovals";
import { agentRules, decide, refusalReason } from "@/lib/agent/control";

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
  mocks.isPro.mockResolvedValue(true);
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
    expect(mocks.scheduleAlert).not.toHaveBeenCalled();
  });

  it("alerts the owner of the key when an action waits, without the command", async () => {
    await check(json(push));
    expect(mocks.scheduleAlert).toHaveBeenCalledTimes(1);
    const [userId, alert] = mocks.scheduleAlert.mock.calls[0];
    expect(userId).toBe("u1");
    expect(alert).toMatchObject({ title: "Claude Code asks for your approval", tag: "agent-request-r1" });
    expect(JSON.stringify(alert)).not.toContain("git push");
  });

  it("makes a request for the owner of the key, with its secrets masked", async () => {
    const response = await check(json({ ...push, userId: "u2", lines: ["TOKEN=abc123secret git push", "docker login -u ana -p Hunter ghcr.io && git push"] }));
    expect(await response.json()).toEqual({ decision: "ask", id: "r1", unchanged: false });
    const saved = mocks.create.mock.calls[0][0];
    expect(saved).toMatchObject({ keyId: "k1", userId: "u1", risks: ["push"] });
    expect(saved.lines[0]).toContain("git push");
    expect(saved.lines[0]).not.toContain("abc123secret");
    expect(saved.lines[1]).toBe("docker login -u ana -p [redacted] ghcr.io && git push");
  });

  it("shows a long line to its end, also when masking makes it longer", async () => {
    const end = " && git push --force origin main";
    for (const start of ["x".repeat(245 - end.length), "x".repeat(500 - end.length), `${"A_TOKEN=b ".repeat(46)}make`]) {
      expect(start.length + end.length).toBeLessThanOrEqual(500);
      const response = await check(json({ ...push, lines: [start + end] }));
      expect(mocks.create.mock.lastCall?.[0].lines[0].endsWith(end)).toBe(true);
      expect(((await response.json()) as { unchanged: boolean }).unchanged).toBe(!start.includes("TOKEN"));
    }
  });

  it("keeps the command that follows a quoted text", async () => {
    const end = " && git push --force origin main";
    for (const [start, shown] of [
      ['git commit -m "Text: fix"', 'git commit -m "Text: [redacted]"'],
      ["git commit -m 'Value: 3'", "git commit -m 'Value: [redacted]'"],
      ['echo "params: a; b"', 'echo "params: [redacted]"'],
      ['curl -H "Cookie: a=b; c=d" https://a.example', 'curl -H "Cookie: [redacted]" https://a.example'],
      [`bash -c "curl -H 'Cookie: a=b' x; rm y"`, `bash -c "curl -H 'Cookie: [redacted]' x; rm y"`],
      ['ssh h "curl -H \\"Cookie: a=b\\" x; rm y"', 'ssh h "curl -H \\"Cookie: [redacted]\\" x; rm y"'],
      ["echo Text: a b", "echo Text: [redacted]"],
      ["git commit -m \"Text: it's\"", 'git commit -m "Text: [redacted]"'],
    ]) {
      await check(json({ ...push, lines: [start + end] }));
      expect(mocks.create.mock.lastCall?.[0].lines[0]).toBe(shown + end);
    }
  });

  it("saves the folder, and does not count it as seen when a part is masked", async () => {
    const ask = async (folder?: string) => ((await (await check(json({ ...push, folder }))).json()) as { unchanged: boolean }).unchanged;
    expect(await ask("~/shop")).toBe(true);
    expect(mocks.create.mock.lastCall?.[0].folder).toBe("~/shop");
    expect(await ask("~/ana@example.com")).toBe(false);
    expect(mocks.create.mock.lastCall?.[0].folder).toBe("~/[email]");
    expect(await ask()).toBe(true);
    expect(mocks.create.mock.lastCall?.[0].folder).toBeNull();
  });

  it("accepts the largest check the plugin sends", async () => {
    const lines = Array.from({ length: 10 }, () => '"'.repeat(500));
    expect((await check(json({ ...push, lines }))).status).toBe(200);
  });

  it("refuses, and logs it, when the agent is stopped or asks too often", async () => {
    mocks.control.mockResolvedValue({ rules: {}, stoppedAt: new Date() });
    expect(await (await check(json({ agent: "claude-code", tool: "Edit" }))).json()).toEqual({ decision: "stopped" });
    mocks.control.mockResolvedValue(undefined);
    mocks.limit.mockResolvedValueOnce({ allowed: false });
    expect(await (await check(json(push))).json()).toEqual({ decision: "limit" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.recordAction.mock.calls.map(([entry]) => entry.status)).toEqual(["denied", "denied"]);
    // The log tells the daily limit from the choice of the owner.
    expect(mocks.recordAction.mock.calls.map(([entry]) => entry.error)).toEqual([null, "Daily limit of approvals reached"]);
    const row = { source: "claude-code", status: "denied", error: "Daily limit of approvals reached" };
    expect(refusalReason(row)).toBe("Daily limit of approvals reached");
    expect(refusalReason({ ...row, error: null })).toBeNull();
    expect(refusalReason({ ...row, source: "chat" })).toBeNull();
  });

  it("leaves the log of a stop to the agent that reports it, and to no other refusal", async () => {
    mocks.control.mockResolvedValue({ rules: {}, stoppedAt: new Date() });
    expect(await (await check(json({ agent: "claude-code", tool: "Edit", reportsStop: true }))).json()).toEqual({ decision: "stopped" });
    expect(mocks.recordAction).not.toHaveBeenCalled();
    mocks.control.mockResolvedValue({ rules: { push: "never" }, stoppedAt: null });
    await check(json({ ...push, reportsStop: true }));
    expect(mocks.recordAction).toHaveBeenCalledOnce();
  });

  it("refuses an unknown key, and a risk without its command", async () => {
    expect((await check(json({ ...push, lines: [] }))).status).toBe(422);
    mocks.findKey.mockResolvedValue(null);
    expect((await check(json(push))).status).toBe(401);
  });
});

describe("an account without Pro", () => {
  beforeEach(() => {
    mocks.isPro.mockResolvedValue(false);
  });

  it("never makes the agent wait and never refuses its actions, whatever rules are left", async () => {
    for (const rules of [{}, { push: "never" }]) {
      mocks.control.mockResolvedValue({ rules, stoppedAt: null });
      expect(await (await check(json(push))).json()).toEqual({ decision: "pass" });
    }
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.recordAction).not.toHaveBeenCalled();
  });

  it("keeps a stop its owner made, and can resume the agent", async () => {
    mocks.control.mockResolvedValue({ rules: {}, stoppedAt: new Date() });
    expect(await (await check(json(push))).json()).toEqual({ decision: "stopped" });
    mocks.update.mockResolvedValue(true);
    expect((await change(json({ stopped: false }), params)).status).toBe(200);
  });

  it("cannot change a rule, nor stop an agent unless one of its actions waits", async () => {
    mocks.update.mockResolvedValue(true);
    mocks.waiting.mockResolvedValue(true);
    expect((await change(json({ rules: { push: "ask", delete: "ask", deploy: "ask" } }), params)).status).toBe(403);
    mocks.waiting.mockResolvedValue(false);
    expect((await change(json({ stopped: true }), params)).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
    mocks.waiting.mockResolvedValue(true);
    expect((await change(json({ stopped: true }), params)).status).toBe(200);
    expect(mocks.waiting).toHaveBeenLastCalledWith("r1", "u1");
  });

  it("can still answer an action that waits", async () => {
    mocks.answer.mockResolvedValue(row);
    expect((await answer(json({ approved: false }), params)).status).toBe(200);
  });

  it("gets no decision when its plan cannot be read, so that the agent keeps its own rules", async () => {
    mocks.isPro.mockRejectedValue(new Error("down"));
    expect((await check(json(push))).status).toBe(503);
    expect((await change(json({ stopped: true }), params)).status).toBe(503);
    expect(mocks.create).not.toHaveBeenCalled();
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
    const request = { id: "r1", agentId: "k1", agentName: "My laptop", tool: "Bash", risks: ["push" as const, "delete" as const], lines: ["rm <a>", "git push"], folder: "~/shop", expiresAt: row.expiresAt.toISOString() };
    const html = renderToStaticMarkup(<AgentRequestCard request={request} busy={false} onAnswer={() => {}} />);
    for (const text of ["My laptop", "Send code (git push) + Delete files or data", "rm &lt;a&gt;\ngit push", "In the folder ~/shop", "Deny", "Approve"]) expect(html).toContain(text);
  });

  it("offer Stop to an agent that works, and Resume to one that is stopped", () => {
    const agent = { id: "k1", name: "My laptop", lastUsedAt: null, stopped: false, rules: agentRules({}) };
    const card = (stopped: boolean) => renderToStaticMarkup(<AgentCard agent={{ ...agent, stopped }} canControl waiting={false} busy={false} onChange={() => {}} />);
    expect(card(false)).toContain(">Stop</button>");
    expect(card(false)).not.toContain("Its next action will be refused");
    expect(card(true)).toContain(">Resume</button>");
    expect(card(true)).toContain("Its next action will be refused");
  });

  it("without Pro, show the offer and only what releases an agent", () => {
    const agent = { id: "k1", name: "My laptop", lastUsedAt: null, stopped: false, rules: agentRules({}) };
    const request = { id: "r1", agentId: "k1", agentName: "My laptop", tool: "Bash", risks: ["push" as const], lines: ["git push"], folder: "~/shop", expiresAt: row.expiresAt.toISOString() };
    const list = (stopped: boolean, waiting: boolean, canControl = false) =>
      renderToStaticMarkup(
        <AgentList state={{ agents: [{ ...agent, stopped }], requests: waiting ? [request] : [], canControl }} refresh={async () => {}} notify={() => {}} />,
      );
    expect(list(false, false)).toContain("are part of Pro");
    expect(list(false, false)).toContain('href="/pricing"');
    expect(list(false, false)).not.toMatch(/>Stop<|>Resume<|>Rules</);
    expect(list(true, false)).toContain(">Resume</button>");
    expect(list(false, true)).toContain(">Stop</button>");
    expect(list(false, false, true)).not.toContain("are part of Pro");
    expect(list(false, false, true)).toContain(">Rules</button>");
  });
});
