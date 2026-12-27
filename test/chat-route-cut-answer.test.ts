import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonSchema, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// Runs the AI SDK's real streamText with a model that never ends its answer: only the time limit of
// the route, or the reader who leaves, ends the call.

const mocks = vi.hoisted(() => ({
  model: null as unknown,
  provider: "google" as string,
  canvasBuildIntent: false,
  recordModelUsage: vi.fn(),
  tools: {} as Record<string, unknown>,
  saveMessage: vi.fn(),
  session: null as unknown,
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: mocks.saveMessage,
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
vi.mock("@/lib/chat/budget-reservations", async (original) => ({
  ...(await original<typeof import("@/lib/chat/budget-reservations")>()),
  reserveDollarBudget: async () => ({ allowed: true, reservation: { key: "held" } }),
}));
vi.mock("@/lib/tools/registry", () => ({
  buildToolsForRequest: () => mocks.tools,
  selectToolSpecs: () => [],
  GUEST_USER_ID: "guest",
}));

import { POST } from "@/app/api/chat/route";
import { CHAT_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { EXPECTED_OUTPUT_TOKENS } from "@/lib/chat/budget-reservations";

/**
 * Gives the chunks of each step, one per read, then never ends. `waiting` resolves once the SDK has
 * read them all and asks for more: nothing here depends on how fast the machine is.
 */
function endlessModel(...steps: unknown[][]) {
  const seen: { signal?: AbortSignal } = {};
  let call = 0;
  let reached = () => {};
  const waiting = new Promise<void>((resolve) => (reached = resolve));
  const model = new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      seen.signal = abortSignal;
      const chunks = [{ type: "stream-start", warnings: [] }, ...steps[call++]];
      const isLast = call === steps.length;
      const stream = new ReadableStream(
        {
          async pull(controller) {
            if (chunks.length > 0) return controller.enqueue(chunks.shift());
            if (!isLast) return controller.close();
            // A new task: what was read has gone through the SDK by then.
            setTimeout(reached, 0);
            await new Promise<void>((_, reject) => {
              abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
            });
          },
        },
        { highWaterMark: 0 },
      );
      return { stream: stream as never };
    },
  });
  return { model, seen, waiting };
}

const text = (delta: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta }];

function chatRequest(signal?: AbortSignal) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      id: "chat-1",
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] }],
      mode: "fast",
    }),
  });
}

const answers = () => mocks.saveMessage.mock.calls.map(([message]) => message).filter((message) => message.role === "assistant");

let limit: AbortController;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  mocks.provider = "google";
  mocks.tools = {};
  mocks.session = { user: { id: "user-1", email: "user-1@example.test" } };
  for (const level of ["info", "log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  limit = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
});

describe("chat route: an answer cut by the time limit", () => {
  it.each(["google", "apex"])("is counted, saved and shown as unfinished (%s)", async (provider) => {
    mocks.provider = provider;
    const { model, waiting } = endlessModel(text("Half an answer"));
    mocks.model = model;
    const response = await POST(chatRequest());
    void waiting.then(() => limit.abort());
    const body = await response.text();
    expect(body).toContain("Half an answer");
    expect(body).toContain(CHAT_INCOMPLETE_TEXT.error);
    expect(body).not.toContain('"type":"abort"');
    expect(mocks.recordModelUsage).toHaveBeenCalledOnce();
    const recorded = mocks.recordModelUsage.mock.calls[0][0];
    expect(recorded.reservation).toEqual({ key: "held" });
    expect(recorded.usage.inputTokens).toBeGreaterThan(0);
    expect(recorded.usage.outputTokens).toBe(EXPECTED_OUTPUT_TOKENS.fast);
    expect(answers()).toHaveLength(1);
    expect(answers()[0].content).toBe(`Half an answer\n\n${CHAT_INCOMPLETE_TEXT.error}`);
  });

  it.each(["google", "apex"])("counts the steps that ended before the cut (%s)", async (provider) => {
    mocks.provider = provider;
    mocks.tools = {
      lookup: tool({ description: "Looks up.", inputSchema: jsonSchema<object>({ type: "object", properties: {} }), execute: async () => "ok" }),
    };
    const ended = {
      type: "finish",
      finishReason: { unified: "tool-calls", raw: "tool_calls" },
      usage: {
        inputTokens: { total: 10_000, noCache: 10_000, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 7, text: 7, reasoning: 0 },
      },
    };
    const { model, waiting } = endlessModel(
      [...text("Looking."), { type: "text-end", id: "t" }, { type: "tool-call", toolCallId: "c1", toolName: "lookup", input: "{}" }, ended],
      text("Found it"),
    );
    mocks.model = model;
    const response = await POST(chatRequest());
    void waiting.then(() => limit.abort());
    await response.text();
    const { usage } = mocks.recordModelUsage.mock.calls[0][0];
    expect(usage.inputTokens).toBeGreaterThan(10_000);
    expect(usage.outputTokens).toBe(EXPECTED_OUTPUT_TOKENS.fast + 7);
    if (provider === "google") expect(answers()[0].content).toBe(`Looking.\n\nFound it\n\n${CHAT_INCOMPLETE_TEXT.error}`);
  });

  it.each(["google", "apex"])("counts a long text by its length (%s)", async (provider) => {
    mocks.provider = provider;
    const { model, waiting } = endlessModel(text("a".repeat(40_000)));
    mocks.model = model;
    const response = await POST(chatRequest());
    void waiting.then(() => limit.abort());
    await response.text();
    expect(mocks.recordModelUsage.mock.calls[0][0].usage.outputTokens).toBe(10_000);
  });

  it("says so when nothing was written", async () => {
    const { model, waiting } = endlessModel([]);
    mocks.model = model;
    const response = await POST(chatRequest());
    void waiting.then(() => limit.abort());
    expect(await response.text()).toContain(CHAT_INCOMPLETE_TEXT.error);
    expect(mocks.recordModelUsage).toHaveBeenCalledOnce();
  });
});

describe("chat route: the reader leaves", () => {
  it.each([false, true])("stops the model of a guest (builder: %s)", async (builder) => {
    mocks.session = null;
    mocks.canvasBuildIntent = builder;
    const { model, seen, waiting } = endlessModel(text("Half"));
    mocks.model = model;
    const reader = new AbortController();
    const response = await POST(chatRequest(reader.signal));
    void waiting.then(() => reader.abort());
    await response.text().catch(() => "");
    expect(seen.signal?.aborted).toBe(true);
    expect(model.doStreamCalls).toHaveLength(1);
    expect(mocks.saveMessage).not.toHaveBeenCalled();
  });

  it("lets the answer of an account go on, so that it is saved", async () => {
    const { model, seen, waiting } = endlessModel(text("Half"));
    mocks.model = model;
    const reader = new AbortController();
    const response = await POST(chatRequest(reader.signal));
    const body = response.text();
    await waiting;
    reader.abort();
    expect(seen.signal?.aborted).toBe(false);
    limit.abort();
    await body;
    expect(answers()).toHaveLength(1);
  });
});
