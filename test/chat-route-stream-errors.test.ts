import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonSchema, simulateReadableStream, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// Runs the AI SDK's real streamText with a scripted model, so the test sees which callbacks the
// SDK really calls for tool errors, invalid tool calls and stream errors.

const mocks = vi.hoisted(() => ({
  model: null as unknown,
  provider: "google" as string,
  canvasBuildIntent: false,
  tools: {} as Record<string, unknown>,
  recordModelUsage: vi.fn(),
  accessError: null as Error | null,
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/integrations/web-search", () => ({
  buildWebSearchContext: vi.fn(),
  searchWeb: vi.fn(),
  isWebSearchConfigured: () => false,
}));
vi.mock("@/lib/observability/analytics", () => ({
  trackChatEvent: vi.fn(),
  trackArtifactEvent: vi.fn(),
  trackFeatureUsage: vi.fn(),
  trackError: vi.fn(),
}));
vi.mock("@/lib/chat/access-gates", () => ({
  evaluateChatAccess: async () => {
    if (mocks.accessError) throw mocks.accessError;
    return { userTier: "free" };
  },
}));
vi.mock("@/lib/chat/policy-runtime", () => ({
  evaluatePolicyRuntime: async () => ({
    killer: null,
    policyWarnings: [],
    effectiveWebSearchRequested: false,
    canvasBuildIntent: mocks.canvasBuildIntent,
    sandboxStatus: null,
    canRunCode: false,
  }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 2_500,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: mocks.model, modelId: "fake-model", provider: mocks.provider }),
}));
vi.mock("@/lib/tools/registry", () => ({
  buildToolsForRequest: () => mocks.tools,
  selectToolSpecs: () => [],
  GUEST_USER_ID: "guest",
}));

import { POST } from "@/app/api/chat/route";

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const finishStop = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage };
const finishTools = { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage };
const textParts = (text: string) => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  finishStop,
];

/** One scripted response per model call; the last one repeats. */
function scriptedModel(script: unknown[][]) {
  let n = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const parts = script[Math.min(n, script.length - 1)];
      n += 1;
      return {
        stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...parts] as never[] }),
      };
    },
  });
}

const PRIVATE_TEXT = "my private note about the contract";

const lookup = tool({
  description: "Looks one thing up.",
  inputSchema: jsonSchema<{ q: string }>({ type: "object", properties: { q: { type: "string" } }, required: ["q"] }),
  execute: async () => {
    throw new Error("lookup service is down");
  },
});

function chatRequest(rawBody?: string) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body:
      rawBody ??
      JSON.stringify({
        messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] }],
        mode: "fast",
      }),
  });
}

const DB_ERROR = 'Failed query: insert into model_usage values ($1, $2)\nparams: user_42,"my private note"';

async function run(rawBody?: string) {
  const res = await POST(chatRequest(rawBody));
  const body = await res.text();
  // Let after()/fallback reports settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const lines = vi
    .mocked(console.error)
    .mock.calls.map((call) => String(call[0]))
    .filter((line) => line.includes('"event":"server.error"'));
  return { res, body, reports: lines.map((line) => JSON.parse(line)), raw: lines.join("\n") };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.provider = "google";
  mocks.canvasBuildIntent = false;
  mocks.accessError = null;
  mocks.tools = {};
  mocks.recordModelUsage.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("chat route: which stream errors are reported", () => {
  it("does not report a tool that throws when the model then answers", async () => {
    mocks.tools = { lookup };
    mocks.model = scriptedModel([
      [{ type: "tool-call", toolCallId: "c1", toolName: "lookup", input: JSON.stringify({ q: "x" }) }, finishTools],
      textParts("Sorry, the lookup failed."),
    ]);
    const { res, body, reports } = await run();
    expect(res.status).toBe(200);
    // The tool's own message stays on the server: the browser gets the generic text.
    expect(body).not.toContain("lookup service is down");
    expect(body).toContain("An error occurred.");
    expect(body).toContain("Sorry, the lookup failed.");
    expect(reports).toEqual([]);
  });

  it("does not report an invalid tool input, and keeps the model's arguments out of the logs", async () => {
    mocks.tools = { lookup };
    mocks.model = scriptedModel([
      [
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "lookup",
          input: JSON.stringify({ wrong: PRIVATE_TEXT }),
        },
        finishTools,
      ],
      textParts("Let me try again."),
    ]);
    const { res, reports, raw } = await run();
    expect(res.status).toBe(200);
    expect(reports).toEqual([]);
    expect(raw).not.toContain(PRIVATE_TEXT);
  });

  it("answers a failure before the stream with a generic message, never the raw error", async () => {
    mocks.accessError = new Error(DB_ERROR);
    const { res, body } = await run();
    expect(res.status).toBe(500);
    expect(body).not.toContain("my private note");
    expect(body).not.toContain("Failed query");
    expect(JSON.parse(body)).toMatchObject({ error: "Something went wrong on our end.", code: "internal_error" });
  });

  it("reports a real stream error once", async () => {
    mocks.model = scriptedModel([[{ type: "error", error: new Error("provider exploded") }]]);
    const { reports } = await run();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ source: "api", route: "/api/chat", status: 500, message: "provider exploded" });
  });

  it("reports a stream error on the text-only path (Apex, Hermes)", async () => {
    mocks.provider = "apex";
    mocks.model = scriptedModel([[{ type: "error", error: new Error("apex upstream failed") }]]);
    const { reports } = await run();
    expect(reports.map((r) => r.message)).toContain("apex upstream failed");
  });

  it("reports a stream error on the two-pass builder path", async () => {
    mocks.canvasBuildIntent = true;
    mocks.model = scriptedModel([[{ type: "error", error: new Error("builder model failed") }]]);
    const { reports } = await run();
    expect(reports.map((r) => r.message)).toContain("builder model failed");
  });

  it("reports a failure in the main path's onFinish, which the SDK would swallow", async () => {
    mocks.model = scriptedModel([textParts("Hello!")]);
    mocks.recordModelUsage.mockRejectedValue(new Error(DB_ERROR));
    const { res, body, reports, raw } = await run();
    expect(res.status).toBe(200);
    expect(body).toContain("Hello!");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ name: "DrizzleQueryError", message: "Failed query (details removed)" });
    expect(raw).not.toMatch(/private note|user_42/);
  });

  it("sends a fixed error text to the browser on the text-only path", async () => {
    mocks.provider = "apex";
    mocks.model = scriptedModel([textParts("Hi")]);
    mocks.recordModelUsage.mockRejectedValue(new Error(DB_ERROR));
    const { body, reports } = await run();
    expect(body).toContain("An error occurred.");
    expect(body).not.toMatch(/Failed query|private note|user_42/);
    expect(reports.length).toBeGreaterThan(0);
  });

  it("sends a fixed error text to the browser on the builder path", async () => {
    mocks.canvasBuildIntent = true;
    mocks.model = scriptedModel([textParts("<html><body>x</body></html>")]);
    mocks.recordModelUsage.mockRejectedValue(new Error(DB_ERROR));
    const { body, reports } = await run();
    expect(body).toContain("An error occurred.");
    expect(body).not.toMatch(/Failed query|private note|user_42/);
    expect(reports.length).toBeGreaterThan(0);
  });

  it("answers 499, not 400, when the client aborts while the body is read", async () => {
    const req = chatRequest();
    Object.defineProperty(req, "json", {
      value: () => Promise.reject(new DOMException("This operation was aborted", "AbortError")),
    });
    const res = await POST(req);
    expect(res.status).toBe(499);
  });

  it("answers malformed JSON with 400 and reports nothing", async () => {
    const { res, body, reports, raw } = await run('{"messages": [secret body');
    expect(res.status).toBe(400);
    expect(body).not.toContain("secret body");
    expect(reports).toEqual([]);
    expect(raw).not.toContain("secret body");
  });
});
