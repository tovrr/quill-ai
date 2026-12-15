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
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { POST } from "@/app/api/chat/route";
import { estimateMessagesTokens } from "@/lib/chat/context-compaction";

const SECRET_WORD = "zebra-confidential";

/** A long conversation in the UI message format the client sends. */
function longConversation(turns: number) {
  const messages: Array<{ id: string; role: string; parts: Array<{ type: "text"; text: string }> }> = [];
  for (let i = 0; i < turns; i += 1) {
    messages.push({ id: `u${i}`, role: "user", parts: [{ type: "text", text: `question ${i} ${SECRET_WORD} ` + "q".repeat(400) }] });
    messages.push({ id: `a${i}`, role: "assistant", parts: [{ type: "text", text: `answer ${i} ` + "a".repeat(400) }] });
  }
  messages.push({ id: "last", role: "user", parts: [{ type: "text", text: "final question" }] });
  return messages;
}

function chatRequest(messages: unknown) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, mode: "advanced" }),
  });
}

function compactionLogs(): unknown[][] {
  return vi.mocked(console.info).mock.calls.filter((call) => call[0] === "[chat] context compacted");
}

function textOf(message: ModelMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canvasBuildIntent = false;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.buildTwoPassBuilderStream.mockImplementation(() => emptyStream());
});

describe("chat route: context compaction", () => {
  it("sends the compacted messages to streamText", async () => {
    const res = await POST(chatRequest(longConversation(20)));
    expect(res.status).toBe(200);

    expect(mocks.streamText).toHaveBeenCalledTimes(1);
    const sent = mocks.streamText.mock.calls[0][0].messages as ModelMessage[];
    expect(sent.length).toBeLessThan(41);
    expect(textOf(sent[0])).toContain("<compacted-history");
    expect(textOf(sent.at(-1)!)).toBe("final question");
    expect(estimateMessagesTokens(sent)).toBeLessThanOrEqual(2_500);
  });

  it("sends the compacted messages and their summary to the two-pass builder", async () => {
    mocks.canvasBuildIntent = true;
    const res = await POST(chatRequest(longConversation(20)));
    expect(res.status).toBe(200);

    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.buildTwoPassBuilderStream).toHaveBeenCalledTimes(1);
    const params = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    const sent = params.modelMessages as ModelMessage[];
    expect(sent.length).toBeLessThan(41);
    expect(typeof params.compactionSummary).toBe("string");
    expect(textOf(sent[0]).startsWith(params.compactionSummary)).toBe(true);
  });

  it("logs counts only: no message text in the compaction log", async () => {
    await POST(chatRequest(longConversation(20)));

    const logs = compactionLogs();
    expect(logs).toHaveLength(1);
    const payload = logs[0][1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(
      [
        "compacted",
        "estimatedTokensAfter",
        "estimatedTokensBefore",
        "mode",
        "requestId",
        "summarizedMessages",
        "summarizedTurns",
        "tier",
      ].sort(),
    );
    for (const key of ["estimatedTokensAfter", "estimatedTokensBefore", "summarizedMessages", "summarizedTurns"]) {
      expect(typeof payload[key]).toBe("number");
    }
    expect(payload.compacted).toBe(true);
    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain(SECRET_WORD);
    expect(serialized).not.toContain("question");
    expect(serialized).not.toContain("compacted-history");
  });

  it("leaves a short conversation untouched and logs nothing", async () => {
    const short = longConversation(1);
    await POST(chatRequest(short));

    const sent = mocks.streamText.mock.calls[0][0].messages as ModelMessage[];
    expect(sent).toHaveLength(3);
    expect(textOf(sent[0])).not.toContain("<compacted-history");
    expect(compactionLogs()).toHaveLength(0);
  });
});
