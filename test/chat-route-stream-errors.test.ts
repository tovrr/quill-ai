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
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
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
  evaluateChatAccess: async () => ({ userTier: "free" }),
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

function chatRequest() {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] }],
      mode: "fast",
    }),
  });
}

async function run() {
  const res = await POST(chatRequest());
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
  mocks.tools = {};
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
    expect(body).toContain("lookup service is down");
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
});
