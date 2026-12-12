import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  searchWeb: vi.fn(),
  buildWebSearchContext: vi.fn(),
  policy: { effectiveWebSearchRequested: false, canvasBuildIntent: false },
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
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-1", email: "u@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => ({ id: "chat-1", userId: "user-1" })),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/integrations/web-search", () => ({
  searchWeb: mocks.searchWeb,
  buildWebSearchContext: mocks.buildWebSearchContext,
}));
vi.mock("@/lib/observability/analytics", () => ({
  trackChatEvent: vi.fn(),
  trackArtifactEvent: vi.fn(),
  trackFeatureUsage: vi.fn(),
  trackError: vi.fn(),
}));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: async () => ({ userTier: "free" }) }));
vi.mock("@/lib/chat/policy-runtime", () => ({
  evaluatePolicyRuntime: async () => ({
    killer: null,
    policyWarnings: [],
    effectiveWebSearchRequested: mocks.policy.effectiveWebSearchRequested,
    canvasBuildIntent: mocks.policy.canvasBuildIntent,
    sandboxStatus: null,
    canRunCode: false,
  }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 100_000,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.buildTwoPassBuilderStream }));
vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { POST } from "@/app/api/chat/route";
import { WEB_SEARCH_SYSTEM_NOTE } from "@/lib/tools/web-search";

function chatRequest() {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: "chat-1",
      mode: "fast",
      webSearch: true,
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "What changed in Next.js 16.5?" }] }],
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.policy.effectiveWebSearchRequested = false;
  mocks.policy.canvasBuildIntent = false;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.buildTwoPassBuilderStream.mockImplementation(() => emptyStream());
  mocks.searchWeb.mockResolvedValue([{ title: "T", url: "https://example.com", snippet: "S" }]);
  mocks.buildWebSearchContext.mockReturnValue("SEARCH CONTEXT");
});

describe("chat route: web search", () => {
  it("gives the model the web_search tool and the citation rules, and searches nothing up front", async () => {
    mocks.policy.effectiveWebSearchRequested = true;
    const res = await POST(chatRequest());
    expect(res.status).toBe(200);

    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).toContain("web_search");
    expect(params.system).toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
    expect(params.system).not.toContain("SEARCH CONTEXT");
  });

  it("offers no web_search tool when web search is off or not allowed", async () => {
    await POST(chatRequest());
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
  });

  it("keeps the search made up front for the two-pass builder, which has no tools", async () => {
    mocks.policy.effectiveWebSearchRequested = true;
    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest());

    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.searchWeb).toHaveBeenCalledTimes(1);
    const params = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(params.systemPrompt).toContain("SEARCH CONTEXT");
    expect(params.systemPrompt).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
  });
});
