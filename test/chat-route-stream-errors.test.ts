import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelMessage } from "ai";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  canvasBuildIntent: false,
}));

function emptyStream() {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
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
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.buildTwoPassBuilderStream }));
vi.mock("@/lib/tools/registry", () => ({
  buildToolsForRequest: () => ({}),
  selectToolSpecs: () => [],
  GUEST_USER_ID: "guest",
}));

import { POST } from "@/app/api/chat/route";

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("chat route: errors raised while streaming", () => {
  it("reports a stream failure even though the 200 was already logged", async () => {
    let streamMessage: string | undefined;
    mocks.streamText.mockImplementation(() => ({
      toUIMessageStream: (options: { onError: (error: unknown) => string }) => {
        streamMessage = options.onError(new Error("model provider dropped the stream"));
        return emptyStream();
      },
    }));

    const res = await POST(chatRequest());
    expect(res.status).toBe(200);
    expect(streamMessage).toBe("model provider dropped the stream");
    await Promise.resolve();

    const reports = vi
      .mocked(console.error)
      .mock.calls.map((call) => String(call[0]))
      .filter((line) => line.includes('"event":"server.error"'))
      .map((line) => JSON.parse(line));
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      source: "api",
      route: "/api/chat",
      status: 500,
      message: "model provider dropped the stream",
    });
  });
});
