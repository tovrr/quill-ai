import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../integrations/claude-code/scripts/guard.mjs");

let server: Server;
let address: string;
let checked: unknown[] = [];
let checkAnswer: { status?: number; body: object };
let requestStatus: string;

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    if (request.method === "POST") {
      checked.push({ key: request.headers.authorization, ...JSON.parse(text) });
      response.statusCode = checkAnswer.status ?? 200;
      response.end(JSON.stringify(checkAnswer.body));
    } else {
      response.end(JSON.stringify({ status: request.url === "/api/agent/check/r1" ? requestStatus : "wrong address" }));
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
function run(env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [script], {
    env: { PATH: process.env.PATH, CLAUDE_PLUGIN_OPTION_API_KEY: "qak_test", CLAUDE_PLUGIN_OPTION_SERVER_URL: address, ...env } as unknown as NodeJS.ProcessEnv,
  });
  child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s1", cwd: "/w", tool_name: "Bash", tool_input: { command: "git push" } }));
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  return new Promise<{ code: number | null; out: { continue?: boolean; hookSpecificOutput: { permissionDecision: string } } | null }>((done) =>
    child.on("close", (code) => done({ code, out: out ? JSON.parse(out) : null })),
  );
}

describe("the check before an action of Claude Code", () => {
  it("says nothing when Nirlo has nothing to say, so Claude Code keeps its own rules", async () => {
    checkAnswer = { body: { decision: "pass" } };
    expect(await run()).toEqual({ code: 0, out: null });
    expect(checked).toEqual([{ key: "Bearer qak_test", agent: "claude-code", tool: "Bash", sessionId: "s1", risks: ["push"], lines: ["git push"] }]);
  });

  it("refuses the action of a stopped agent and ends its turn", async () => {
    checkAnswer = { body: { decision: "stopped" } };
    expect((await run()).out).toMatchObject({ continue: false, hookSpecificOutput: { permissionDecision: "deny" } });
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
    checkAnswer = { body: { decision: "ask", id: "r1" } };
    requestStatus = status;
    expect((await run()).out).toMatchObject({ hookSpecificOutput: { permissionDecision: decision } });
  });

  it("only warns when Nirlo does not answer, and does nothing without a key", async () => {
    checkAnswer = { status: 503, body: {} };
    expect(await run()).toEqual({ code: 1, out: null });
    expect(await run({ CLAUDE_PLUGIN_OPTION_API_KEY: "" })).toEqual({ code: 0, out: null });
  });
});
