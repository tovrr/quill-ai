import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  searchWeb: vi.fn(),
  buildWebSearchContext: vi.fn(),
  policy: { canvasBuildIntent: false },
  searchConfigured: true,
  recordAction: vi.fn(),
  updateAction: vi.fn(),
  searchQuotaReached: false,
  checkRateLimit: vi.fn(),
  searchQuotaLeft: true,
  evaluatePolicyRuntime: vi.fn(),
  evaluateChatAccess: vi.fn(),
  paid: false,
  session: { user: { id: "user-1", email: "u@example.test" } } as { user: { id: string; email: string } } | null,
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
  auth: { api: { getSession: async () => mocks.session } },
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
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock("@/lib/integrations/web-search", () => ({
  searchWeb: mocks.searchWeb,
  buildWebSearchContext: mocks.buildWebSearchContext,
  isWebSearchConfigured: () => mocks.searchConfigured,
}));
vi.mock("@/db", () => ({
  db: {
    insert: () => ({ values: (row: object) => (mocks.recordAction(row), { returning: async () => [{ id: "log-1" }] }) }),
    update: () => ({ set: (patch: object) => ({ where: async () => mocks.updateAction(patch) }) }),
  },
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
vi.mock("@/lib/execution/service", () => ({
  executeCode: vi.fn(),
  isExecutionAvailable: () => false,
  getExecutionBackend: () => null,
}));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { POST } from "@/app/api/chat/route";
import { WEB_SEARCH_AUTO_SYSTEM_NOTE, WEB_SEARCH_SYSTEM_NOTE } from "@/lib/tools/web-search";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import type { PolicyRuntimeInput } from "@/lib/chat/policy-runtime";
import { buildNoWebAccessNote } from "@/lib/chat/research-intent";

const searchCharges = () =>
  mocks.checkRateLimit.mock.calls
    .map((call) => call[0])
    .filter((arg: { key: string }) => arg.key.startsWith("websearch:"));

const NO_WEB_NOTE_START = "Live web search is not available for this message.";
const RESEARCH_STARTER = "Research the top 5 AI coding assistants in 2026 and compare them in a table.";

function chatRequest(text = "What changed in Next.js 16.5?", webSearch = true, extra: object = {}) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: "chat-1",
      mode: "fast",
      webSearch,
      ...extra,
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text }] }],
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.policy.canvasBuildIntent = false;
  mocks.searchConfigured = true;
  mocks.searchQuotaReached = false;
  mocks.paid = false;
  mocks.session = { user: { id: "user-1", email: "u@example.test" } };
  // The real policy-runtime.ts; only the build intent can be forced by a test.
  mocks.evaluatePolicyRuntime.mockImplementation(async (input: PolicyRuntimeInput) => {
    const { evaluatePolicyRuntime } =
      await vi.importActual<typeof import("@/lib/chat/policy-runtime")>("@/lib/chat/policy-runtime");
    const result = await evaluatePolicyRuntime(input);
    return { ...result, canvasBuildIntent: result.canvasBuildIntent || mocks.policy.canvasBuildIntent };
  });
  mocks.searchQuotaLeft = true;
  mocks.checkRateLimit.mockImplementation(async ({ key }: { key: string }) =>
    key.startsWith("websearch:") && !mocks.searchQuotaLeft
      ? { allowed: false, limit: 20, remaining: 0, retryAfterSeconds: 60 }
      : { allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 },
  );
  mocks.evaluateChatAccess.mockImplementation(async (input: { effectiveWebSearchRequested: boolean }) =>
    input.effectiveWebSearchRequested && mocks.searchQuotaReached
      ? {
          userTier: "free",
          hasPaidAccess: mocks.paid,
          failure: {
            status: 429,
            errorCode: "web_search_daily_quota_reached",
            message: "Daily web search limit reached (20/day).",
          },
        }
      : { userTier: mocks.paid ? "pro" : "free", hasPaidAccess: mocks.paid },
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.buildTwoPassBuilderStream.mockImplementation(() => emptyStream());
  mocks.searchWeb.mockResolvedValue([{ title: "T", url: "https://example.com", snippet: "S" }]);
  mocks.buildWebSearchContext.mockReturnValue("SEARCH CONTEXT");
});

describe("chat route: limit per minute", () => {
  const refusal = { allowed: false, limit: 20, remaining: 0, retryAfterSeconds: 30 };

  it("says that Nirlo could not answer when the count could not be read, and calls no model", async () => {
    mocks.checkRateLimit.mockResolvedValue({ ...refusal, unavailable: true });
    const res = await POST(chatRequest());
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toEqual({ error: LIMIT_UNAVAILABLE_MESSAGE });
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("still answers 429 past the limit", async () => {
    mocks.checkRateLimit.mockResolvedValue(refusal);
    const res = await POST(chatRequest());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toContain("Too many requests");
    expect(mocks.streamText).not.toHaveBeenCalled();
  });
});

describe("chat route: web search", () => {
  it("gives the model the web_search tool and the citation rules, and searches nothing up front", async () => {
    const res = await POST(chatRequest());
    expect(res.status).toBe(200);

    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).toContain("web_search");
    expect(params.system).toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
    expect(params.system).not.toContain("SEARCH CONTEXT");
  });

  it("offers no web_search tool when web search is off or not allowed", async () => {
    await POST(chatRequest(undefined, false));
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
  });

  it("keeps the search made up front for the two-pass builder, which has no tools", async () => {
    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest());

    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.searchWeb).toHaveBeenCalledTimes(1);
    const params = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(params.systemPrompt).toContain("SEARCH CONTEXT");
    expect(params.systemPrompt).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
  });

  it("logs the builder's own search in the agent action log, a failed one included", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest());
    expect(mocks.recordAction).toHaveBeenCalledTimes(1);
    expect(mocks.recordAction.mock.calls[0][0]).toMatchObject({
      userId: "user-1",
      chatId: "chat-1",
      source: "chat",
      action: "web_search",
      risk: "network",
      status: "requested",
    });
    expect(mocks.updateAction.mock.calls[0][0]).toMatchObject({ status: "executed" });

    mocks.searchWeb.mockRejectedValueOnce(new Error("down"));
    expect((await POST(chatRequest())).status).toBe(200);
    expect(mocks.updateAction.mock.calls[1][0]).toMatchObject({ status: "failed", error: "down" });
    vi.unstubAllEnvs();
  });
});

describe("chat route: research messages without the Web search button, paid account", () => {
  beforeEach(() => {
    mocks.paid = true;
  });

  it("turns web search on for the home Research card when the button is off", async () => {
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({
      webSearchRequested: false,
      autoWebSearch: true,
    });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).toContain("web_search");
    // The softer note: search only for facts from outside the user's code.
    expect(params.system).toContain(WEB_SEARCH_AUTO_SYSTEM_NOTE);
    expect(params.system).not.toContain(WEB_SEARCH_SYSTEM_NOTE);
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

  it("charges no search up front when only Quill turned search on, so the message is never refused", async () => {
    mocks.searchQuotaReached = true;
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    expect(mocks.evaluateChatAccess).toHaveBeenCalledTimes(1);
    expect(mocks.evaluateChatAccess.mock.calls[0][0]).toMatchObject({ effectiveWebSearchRequested: false });
    expect(searchCharges()).toHaveLength(0);
    expect(Object.keys(mocks.streamText.mock.calls[0][0].tools)).toContain("web_search");
  });

  it("charges the daily search quota once, at the first search the model really runs", async () => {
    await POST(chatRequest(RESEARCH_STARTER, false));
    const webSearch = mocks.streamText.mock.calls[0][0].tools.web_search;
    const ctx = { toolCallId: "t1", messages: [] };

    await webSearch.execute({ query: "AI coding assistants 2026" }, ctx);
    await webSearch.execute({ query: "Cursor pricing" }, ctx);

    expect(searchCharges()).toEqual([expect.objectContaining({ key: "websearch:daily:user:user-1", max: 100 })]);
    expect(mocks.searchWeb).toHaveBeenCalledTimes(2);
  });

  it("refuses the search, not the message, past the daily search limit", async () => {
    mocks.searchQuotaLeft = false;
    await POST(chatRequest(RESEARCH_STARTER, false));
    const result = await mocks.streamText.mock.calls[0][0].tools.web_search.execute(
      { query: "AI coding assistants 2026" },
      { toolCallId: "t1", messages: [] },
    );

    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("Daily web search limit reached");
    expect(mocks.searchWeb).not.toHaveBeenCalled();
  });

  it("does not tell the model that the limit is reached when the count could not be read", async () => {
    mocks.checkRateLimit.mockImplementation(async ({ key }: { key: string }) => ({
      allowed: !key.startsWith("websearch:"),
      unavailable: key.startsWith("websearch:"),
    }));
    await POST(chatRequest(RESEARCH_STARTER, false));
    const result = await mocks.streamText.mock.calls[0][0].tools.web_search.execute(
      { query: "AI coding assistants 2026" },
      { toolCallId: "t1", messages: [] },
    );

    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("Web search could not answer just now.");
    expect(result.error).not.toContain("limit reached");
    expect(mocks.searchWeb).not.toHaveBeenCalled();
  });

  it("still refuses past the search limit when the user pressed the Web search button", async () => {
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

describe("chat route: research messages, free account (asked first in the chat)", () => {
  it("does not search before the user accepts: no tool, no charge, the out-of-date note instead", async () => {
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).not.toContain(WEB_SEARCH_AUTO_SYSTEM_NOTE);
    expect(params.system).toContain(NO_WEB_NOTE_START);
    expect(searchCharges()).toHaveLength(0);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
  });

  it("searches once the user accepts: the card sends the Web search flag, charged up front", async () => {
    const res = await POST(chatRequest(RESEARCH_STARTER, true));
    expect(res.status).toBe(200);

    expect(mocks.evaluateChatAccess.mock.calls[0][0]).toMatchObject({ effectiveWebSearchRequested: true });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).toContain("web_search");
    expect(params.system).toContain(WEB_SEARCH_SYSTEM_NOTE);
  });

  it("at 0 searches left, the Web search flag is refused with a 429, not answered without telling", async () => {
    // The card is not shown at 0 (web-search-offer.ts); if a flag still comes, the button rule applies.
    mocks.searchQuotaReached = true;
    const res = await POST(chatRequest(RESEARCH_STARTER, true));
    expect(res.status).toBe(429);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("at 0 searches left, a message sent without the flag is answered with the out-of-date note", async () => {
    mocks.searchQuotaReached = true;
    mocks.searchQuotaLeft = false;
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).toContain(NO_WEB_NOTE_START);
    expect(searchCharges()).toHaveLength(0);
  });
});

describe("chat route: research messages from a guest", () => {
  it("gets no web_search tool and the guest version of the out-of-date note", async () => {
    mocks.session = null;
    const res = await POST(chatRequest(RESEARCH_STARTER, false));
    expect(res.status).toBe(200);

    expect(mocks.evaluatePolicyRuntime.mock.calls[0][0]).toMatchObject({ autoWebSearch: false });
    const params = mocks.streamText.mock.calls[0][0];
    expect(Object.keys(params.tools)).not.toContain("web_search");
    expect(params.system).toContain(buildNoWebAccessNote({ signedIn: false }));
  });
});

describe("chat route: answer language", () => {
  it("reaches the model in the chat and in the page builder", async () => {
    const extra = { userCustomization: { language: "fr" } };
    await POST(chatRequest("Hello", false, extra));
    expect(mocks.streamText.mock.calls[0][0].system).toContain("in French, even when");

    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest("Build a page", false, extra));
    expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain("in French, even when");
  });
});

describe("chat route: requested length and format", () => {
  const FORMAT_RULE = "Begin with the content itself";

  it("asks for a best effort in the chat, within the safety and honesty rules", async () => {
    await POST(chatRequest("Explain how a sailing boat works, in exactly 12 sections of 100 words.", false));
    const { system } = mocks.streamText.mock.calls[0][0];
    expect(system).toContain(FORMAT_RULE);
    expect(system).toContain("What you refuse for safety stays the same");
    expect(system).toContain("instead of inventing it");
    // The last instruction, after the notes on web search and the user's own instructions.
    expect(system.split("\n\n").at(-1)).toContain(FORMAT_RULE);
  });

  it("leaves it out of a build request", async () => {
    mocks.policy.canvasBuildIntent = true;
    await POST(chatRequest("Build a landing page.", false));
    expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).not.toContain(FORMAT_RULE);
  });
});

describe("chat route: knowledge base", () => {
  it.each([
    ["", false],
    ["key", true],
  ])("offers search_knowledge_base only when the server can search: key %j", async (key, offered) => {
    vi.stubEnv("OPENAI_API_KEY", key);
    await POST(chatRequest(undefined, false));
    expect(Object.keys(mocks.streamText.mock.calls[0][0].tools).includes("search_knowledge_base")).toBe(offered);
    vi.unstubAllEnvs();
  });
});
