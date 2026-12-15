import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  searchWeb: vi.fn(),
  buildWebSearchContext: vi.fn(),
  policy: { effectiveWebSearchRequested: false, canvasBuildIntent: false },
  searchConfigured: true,
  searchQuotaReached: false,
  evaluatePolicyRuntime: vi.fn(),
  evaluateChatAccess: vi.fn(),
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
  isWebSearchConfigured: () => mocks.searchConfigured,
}));
vi.mock("@/lib/observability/analytics", () => ({
  trackChatEvent: vi.fn(),
  trackArtifactEvent: vi.fn(),
  trackFeatureUsage: vi.fn(),
  trackError: vi.fn(),
}));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: mocks.evaluateChatAccess }));
vi.mock("@/lib/chat/policy-runtime", () => ({ evaluatePolicyRuntime: mocks.evaluatePolicyRuntime }));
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

const NO_WEB_NOTE_START = "Live web search is not available for this message.";
const RESEARCH_STARTER = "Research the top 5 AI coding assistants in 2026 and compare them in a table.";

function chatRequest(text = "What changed in Next.js 16.5?", webSearch = true) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: "chat-1",
      mode: "fast",
      webSearch,
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text }] }],
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.policy.effectiveWebSearchRequested = false;
  mocks.policy.canvasBuildIntent = false;
  mocks.searchConfigured = true;
  mocks.searchQuotaReached = false;
  // Mirrors policy-runtime.ts for an agent with no web search policy.
  mocks.evaluatePolicyRuntime.mockImplementation(
    async (input: { webSearchRequested: boolean; autoWebSearch?: boolean }) => {
      const auto = Boolean(input.autoWebSearch) && !input.webSearchRequested;
      const effective = mocks.policy.effectiveWebSearchRequested || auto;
      return {
        killer: null,
        policyWarnings: [],
        effectiveWebSearchRequested: effective,
        webSearchAuto: effective && !input.webSearchRequested,
        canvasBuildIntent: mocks.policy.canvasBuildIntent,
        sandboxStatus: null,
        canRunCode: false,
      };
    },
  );
  mocks.evaluateChatAccess.mockImplementation(async (input: { effectiveWebSearchRequested: boolean }) =>
    input.effectiveWebSearchRequested && mocks.searchQuotaReached
      ? {
          userTier: "free",
          failure: { status: 429, errorCode: "web_search_daily_quota_reached", message: "Daily web search limit reached (20/day)." },
        }
      : { userTier: "free" },
  );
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

describe("chat route: research messages without the Web search button", () => {
  it("turns web search on for the home Research card when the button is off", async () => {
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ webSearchRequested: false, autoWebSearch: true });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).toContain("web_search");
    expect(params.system).toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(params.system).not.toContain(NO_WEB_NOTE_START);
  });

  it("leaves web search off for a message that asks for nothing current", async () => {
    await POST(chatRequest("Write a haiku about rain.", false));

    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ autoWebSearch: false });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(params.system).not.toContain(NO_WEB_NOTE_START);
  });

  it("tells the model its facts may be out of date when search is not set up", async () => {
    mocks.searchConfigured = false;
    await POST(chatRequest(RESEARCH_STARTER, false));

    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ autoWebSearch: false });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).toContain(NO_WEB_NOTE_START);
  });

  it("does not refuse the message when only Quill turned search on and the search limit is reached", async () => {
    mocks.searchQuotaReached = true;
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    expect(mocks.evaluateChatAccess).toHaveBeenCalledTimes(2);
    expect(mocks.evaluateChatAccess.mock.calls[1][0]).toMatchObject({ effectiveWebSearchRequested: false });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).toContain(NO_WEB_NOTE_START);
  });

  it("still refuses past the search limit when the user pressed the Web search button", async () => {
    mocks.policy.effectiveWebSearchRequested = true;
    mocks.searchQuotaReached = true;
    const res = await POST(chatRequest(RESEARCH_STARTER, true));
    expect(res.status).toBe(429);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("does not turn search on for a build request, nor add the out-of-date note to it", async () => {
    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest("Build a landing page that compares the best 2026 laptops.", false));
    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ autoWebSearch: false });
    const params = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(params.systemPrompt).not.toContain(NO_WEB_NOTE_START);
  });

  it("uses no search for an everyday coding message", async () => {
    await POST(chatRequest("Write a function to search for duplicates", false));
    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ autoWebSearch: false });
    expect(mocks.streamText.mock.calls[0][0].system).not.toContain(NO_WEB_NOTE_START);
  });
});
