import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { shortFolder } from "../integrations/claude-code/scripts/action.mjs";

const script = path.resolve(__dirname, "../integrations/claude-code/scripts/guard.mjs");

// Each request for an approval waits 2 seconds before it looks at the answer.
vi.setConfig({ testTimeout: 20_000 });

let server: Server;
let address: string;
let checked: unknown[] = [];
let checkAnswer: { status?: number; body: object | string };
let requestStatus: string;
/** The next answers about the request, before `requestStatus`. */
let requestAnswers: unknown[] = [];

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    if (request.method === "POST") {
      checked.push({ key: request.headers.authorization, ...JSON.parse(text) });
      response.statusCode = checkAnswer.status ?? 200;
      response.end(typeof checkAnswer.body === "string" ? checkAnswer.body : JSON.stringify(checkAnswer.body));
    } else {
      const early = requestAnswers.splice(0, 1);
      response.end(JSON.stringify(early.length > 0 ? early[0] : { status: request.url === "/api/agent/check/r1" ? requestStatus : "wrong address" }));
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  checked = [];
});

/** Runs the script as Claude Code does, before the command `git push`. */
function run(env: Record<string, string> = {}, input: object = { command: "git push" }, cwd = "/w") {
  const child = spawn(process.execPath, [script], {
    env: { PATH: process.env.PATH, CLAUDE_PLUGIN_OPTION_API_KEY: "qak_test", CLAUDE_PLUGIN_OPTION_SERVER_URL: address, ...env } as unknown as NodeJS.ProcessEnv,
  });
  child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Bash", tool_input: input }));
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  return new Promise<{ code: number | null; out: { continue?: boolean; hookSpecificOutput: { permissionDecision: string; permissionDecisionReason?: string } } | null }>((done) =>
    child.on("close", (code) => done({ code, out: out ? JSON.parse(out) : null })),
  );
}

describe("the check before an action of Claude Code", () => {
  it("says nothing when Nirlo has nothing to say, so Claude Code keeps its own rules", async () => {
    checkAnswer = { body: { decision: "pass" } };
    expect(await run()).toEqual({ code: 0, out: null });
    expect(checked).toEqual([{ key: "Bearer qak_test", agent: "claude-code", tool: "Bash", sessionId: "s1", risks: ["push"], lines: ["git push"], folder: "/w" }]);
  });

  it("tells the folder without the name of the user", async () => {
    checkAnswer = { body: { decision: "pass" } };
    await run({ HOME: "/home/ana" }, undefined, "/home/ana/shop/src");
    await run({}, { command: "ls" });
    expect(checked.map((check) => (check as { folder?: string }).folder)).toEqual(["~/shop/src", undefined]);
    expect(shortFolder("/home/ana", "/home/ana")).toEqual({ folder: "~", whole: true });
    expect(shortFolder("/home/anabel/x", "/home/ana")).toEqual({ folder: "/home/anabel/x", whole: true });
    expect(shortFolder("C:\\Users\\ana\\shop", "C:\\Users\\ana").folder).toMatch(/^(~|C:\\Users\\ana)\\shop$/);
    expect(shortFolder(undefined)).toEqual({ whole: true });
    // Cut between the two halves of a character: neither is left alone.
    expect(shortFolder(`/${"😀".repeat(300)}`).folder).toMatch(/^…(?:😀)+$/u);
    expect(shortFolder(`/${"😀".repeat(300)}a`).folder).toMatch(/^…(?:😀)+a$/u);
  });

  it("does not approve a command whose folder is not shown whole", async () => {
    checkAnswer = { body: { decision: "ask", id: "r1", unchanged: true } };
    requestStatus = "approved";
    for (const folder of [`/${"x".repeat(600)}/end`, "/a\u202Eb"]) expect((await run({}, undefined, folder)).out).toBeNull();
    expect((checked[0] as { folder: string }).folder).toMatch(/^…x+\/end$/);
    expect((checked[0] as { folder: string }).folder).toHaveLength(500);
  });

  it("refuses the action of a stopped agent and ends its turn", async () => {
    checkAnswer = { body: { decision: "stopped" } };
    expect((await run()).out).toMatchObject({ continue: false, hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("tells what a stopped agent wanted to do only once it is refused", async () => {
    checkAnswer = { body: { decision: "stopped" } };
    await run({}, { command: "ls src" });
    const sender = { key: "Bearer qak_test", agent: "claude-code", tool: "Bash", sessionId: "s1" };
    expect(checked).toEqual([
      { ...sender, reportsStop: true },
      { ...sender, status: "denied", command: "ls src" },
    ]);

    checked = [];
    await run();
    expect(checked).toHaveLength(1);
  });

  it("refuses what the rules never allow", async () => {
    checkAnswer = { body: { decision: "refused" } };
    expect((await run()).out).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it.each([
    ["approved", "allow"],
    ["denied", "deny"],
    ["expired", "deny"],
    ["stopped", "deny"],
  ])("waits for the answer: %s", async (status, decision) => {
    checkAnswer = { body: { decision: "ask", id: "r1", unchanged: true } };
    requestStatus = status;
    expect((await run()).out).toMatchObject({ hookSpecificOutput: { permissionDecision: decision } });
  });

  it.each(["false", "true"])("still waits after an answer that says nothing, with strict mode %s", async (strict) => {
    checkAnswer = { body: { decision: "ask", id: "r1", unchanged: true } };
    requestStatus = "denied";
    requestAnswers = [null];
    const { code, out } = await run({ CLAUDE_PLUGIN_OPTION_STRICT_MODE: strict });
    expect(code).toBe(0);
    expect(out).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(requestAnswers).toEqual([]);
  });

  it.each([
    ["a line was not sent", true, { command: "make all\ngit push" }],
    ["a line was cut", true, { command: `git push # ${"x".repeat(600)}` }],
    ["Nirlo masked a part", false, { command: "git push" }],
    ["an older server does not tell", undefined, { command: "git push" }],
    ["it runs outside the sandbox", true, { command: "git push", dangerouslyDisableSandbox: true }],
  ])("leaves its question to Claude Code after an approval when %s", async (_why, unchanged, input) => {
    checkAnswer = { body: { decision: "ask", id: "r1", unchanged } };
    requestStatus = "approved";
    expect(await run({}, input)).toEqual({ code: 0, out: null });
  });

  it("tells the daily limit from a rule", async () => {
    const reason = async (decision: string) => {
      checkAnswer = { body: { decision } };
      return (await run()).out?.hookSpecificOutput.permissionDecisionReason;
    };
    expect(await reason("limit")).toContain("200 actions a day");
    expect(await reason("refused")).toContain("never allow");
  });

  it("only warns when Nirlo does not answer, and does nothing without a key", async () => {
    checkAnswer = { status: 503, body: {} };
    expect(await run()).toEqual({ code: 1, out: null });
    expect(await run({ CLAUDE_PLUGIN_OPTION_API_KEY: "" })).toEqual({ code: 0, out: null });
    expect(await run({ CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false" })).toEqual({ code: 1, out: null });
  });
});

describe("the key", () => {
  /** What a script writes for the user, which Claude Code also keeps in the file of the session. */
  const warning = (file: string, key: string) =>
    new Promise<string>((done) => {
      const child = spawn(process.execPath, [path.join(path.dirname(script), file)], {
        env: { PATH: process.env.PATH, CLAUDE_PLUGIN_OPTION_API_KEY: key, CLAUDE_PLUGIN_OPTION_SERVER_URL: address } as unknown as NodeJS.ProcessEnv,
      });
      let text = "";
      child.stderr.on("data", (chunk) => (text += chunk));
      child.on("close", () => done(text));
      child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", cwd: "/w", tool_name: "Bash", tool_input: { command: "ls" } }));
    });

  it("is used without the spaces and line ends of a paste", async () => {
    checkAnswer = { body: { decision: "pass" } };
    expect(await run({ CLAUDE_PLUGIN_OPTION_API_KEY: " qak_te\r\nst\n" })).toEqual({ code: 0, out: null });
    expect(checked).toMatchObject([{ key: "Bearer qak_test" }]);
  });

  it.each(["guard.mjs", "report.mjs"])("is never in a warning of %s", async (file) => {
    const text = await warning(file, "qak_fake\u0001key");
    expect(text).toContain("invalid Nirlo key");
    expect(text).not.toMatch(/qak_|fake/);
  });
});

describe("strict mode", () => {
  const strict = { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" };

  it.each<[string, { status?: number; body: object | string }, Record<string, string>, string]>([
    ["Nirlo is down", { status: 503, body: {} }, {}, "Nirlo answered 503"],
    ["the key is revoked", { status: 401, body: {} }, {}, "Nirlo answered 401"],
    ["the answer is not one of Nirlo", { body: {} }, {}, "unknown answer"],
    ["the answer is a web page", { body: "PAGE of a network" }, {}, "unknown answer"],
    ["the address is wrong", { body: {} }, { CLAUDE_PLUGIN_OPTION_SERVER_URL: "PAGE" }, "The Nirlo address must start with https://"],
    ["the address holds a password", { body: {} }, { CLAUDE_PLUGIN_OPTION_SERVER_URL: "http://ana:PAGE@127.0.0.1:1" }, "fetch failed"],
    ["the key holds a sign no key has", { body: {} }, { CLAUDE_PLUGIN_OPTION_API_KEY: "qak_PAGE\u0001" }, "invalid Nirlo key"],
    ["nothing listens at the address", { body: {} }, { CLAUDE_PLUGIN_OPTION_SERVER_URL: "http://127.0.0.1:1" }, "fetch failed"],
    ["there is no key", { body: { decision: "pass" } }, { CLAUDE_PLUGIN_OPTION_API_KEY: "" }, "no Nirlo key"],
  ])("refuses a risky command when %s", async (_why, body, env, reason) => {
    checkAnswer = body;
    const { code, out } = await run({ ...strict, ...env });
    expect(code).toBe(0);
    expect(out?.hookSpecificOutput.permissionDecision).toBe("deny");
    // The cause is in our own words: the agent never reads the key, the address or the answer.
    expect(out?.hookSpecificOutput.permissionDecisionReason).toContain(`(${reason}`);
    expect(out?.hookSpecificOutput.permissionDecisionReason).not.toContain("PAGE");
    // The agent is not stopped: it can go on with something else.
    expect(out?.continue).toBeUndefined();
  });

  it("only warns for a command without a known risk", async () => {
    checkAnswer = { status: 503, body: {} };
    expect(await run(strict, { command: "ls" })).toEqual({ code: 1, out: null });
  });

  it("changes nothing when Nirlo answers", async () => {
    checkAnswer = { body: { decision: "pass" } };
    expect(await run(strict)).toEqual({ code: 0, out: null });
    checkAnswer = { body: { decision: "ask", id: "r1", unchanged: true } };
    requestStatus = "approved";
    expect((await run(strict)).out).toMatchObject({ hookSpecificOutput: { permissionDecision: "allow" } });
  });
});
