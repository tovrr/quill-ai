import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  executeCode: vi.fn(),
  enhancedExecute: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/execution/service", () => ({
  executeCode: mocks.executeCode,
  isExecutionAvailable: () => true,
  SUPPORTED_LANGUAGES: ["python"],
  MAX_EXECUTION_TIMEOUT_MS: 20_000,
}));
vi.mock("@/lib/execution/enhanced-service", () => ({ enhancedExecutionService: { execute: mocks.enhancedExecute } }));

import { buildRunCodeTool } from "@/lib/tools/run-code";
import { POST as execute } from "@/app/api/sandbox/execute/route";
import { POST as enhancedExecute } from "@/app/api/sandbox/enhanced-execute/route";

const RESULT = { ok: true, stdout: "1", stderr: "", exitCode: 0, durationMs: 1 };
const request = (body: object = { code: "print(1)", language: "python" }) =>
  new Request("http://localhost/api/sandbox", { method: "POST", body: JSON.stringify(body) });

const routes = [
  { name: "execute", post: execute, run: mocks.executeCode },
  { name: "enhanced-execute", post: enhancedExecute, run: mocks.enhancedExecute },
];

let user = 0;
beforeEach(() => {
  vi.clearAllMocks();
  // A new user per test: the counters live in memory for the whole file.
  mocks.session = { user: { id: `sandbox-user-${++user}` } };
  mocks.executeCode.mockResolvedValue(RESULT);
  mocks.enhancedExecute.mockResolvedValue(RESULT);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe.each(routes)("/api/sandbox/$name", ({ post, run }) => {
  it("answers 401 without a session and runs nothing", async () => {
    mocks.session = null;
    expect((await post(request())).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("stops at the daily quota of the user, and only of that user", async () => {
    vi.stubEnv("SANDBOX_DAILY_EXECUTIONS", "2");
    expect((await post(request())).status).toBe(200);
    expect((await post(request())).status).toBe(200);
    const refused = await post(request());
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Daily code execution limit reached (2/day)." });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(run).toHaveBeenCalledTimes(2);

    mocks.session = { user: { id: `sandbox-user-${++user}` } };
    expect((await post(request())).status).toBe(200);
  });

  it("runs one execution at a time, then accepts the next", async () => {
    let finish!: (value: typeof RESULT) => void;
    run.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = post(request());
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));

    const second = await post(request());
    expect(second.status).toBe(429);
    expect((await second.json()).error).toBe("Another code execution is still running. Please retry when it finishes.");
    expect(run).toHaveBeenCalledTimes(1);

    finish(RESULT);
    expect((await first).status).toBe(200);
    expect((await post(request())).status).toBe(200);
  });
});

describe("run_code", () => {
  type Executable = { execute: (input: unknown, options: unknown) => Promise<{ ok: boolean; error?: string }> };
  const runCode = () =>
    (buildRunCodeTool(mocks.session!.user.id) as unknown as Executable).execute(
      { code: "print(1)", language: "python" },
      { toolCallId: "t", messages: [] },
    );

  it("shares the daily quota of the sandbox routes", async () => {
    vi.stubEnv("SANDBOX_DAILY_EXECUTIONS", "2");
    expect((await execute(request())).status).toBe(200);
    expect((await runCode()).ok).toBe(true);
    expect(await runCode()).toEqual({ ok: false, error: "Daily code execution limit reached (2/day)." });
    expect((await execute(request())).status).toBe(429);
    expect(mocks.executeCode).toHaveBeenCalledTimes(2);
  });

  it("does not run beside another execution of the same user", async () => {
    let finish!: (value: typeof RESULT) => void;
    mocks.executeCode.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = runCode();
    await vi.waitFor(() => expect(mocks.executeCode).toHaveBeenCalledTimes(1));
    expect(await runCode()).toEqual({
      ok: false,
      error: "Another code execution is still running. Please retry when it finishes.",
    });
    expect((await execute(request())).status).toBe(429);
    finish(RESULT);
    expect((await first).ok).toBe(true);
    expect((await runCode()).ok).toBe(true);
  });
});

it("shares the quota between both routes", async () => {
  vi.stubEnv("SANDBOX_DAILY_EXECUTIONS", "1");
  expect((await execute(request())).status).toBe(200);
  expect((await enhancedExecute(request())).status).toBe(429);
});

it("gives the slot back when an execution throws", async () => {
  mocks.enhancedExecute.mockRejectedValueOnce(new Error("boom"));
  expect((await enhancedExecute(request())).status).toBe(500);
  expect((await enhancedExecute(request())).status).toBe(200);
});

it("does not count a validation without execution", async () => {
  vi.stubEnv("SANDBOX_DAILY_EXECUTIONS", "0");
  const res = await enhancedExecute(request({ code: "print(1)", language: "python", validateOnly: true }));
  expect(res.status).toBe(200);
});
