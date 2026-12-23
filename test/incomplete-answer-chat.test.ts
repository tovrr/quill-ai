import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonSchema, simulateReadableStream, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// The chat route and the page builder with the real AI SDK and the real provider packages: only
// the HTTP reply is scripted (helpers/provider-endings.ts).

const mocks = vi.hoisted(() => ({
  model: null as unknown,
  signedIn: true,
  provider: "google" as string,
  canvasBuildIntent: false,
  tools: {} as Record<string, unknown>,
  recordModelUsage: vi.fn(),
  saveMessage: vi.fn(),
  createArtifactVersion: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => (mocks.signedIn ? { user: { id: "user-1", email: "" } } : null) } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: mocks.saveMessage,
  createArtifactVersion: mocks.createArtifactVersion,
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
vi.mock("@/lib/chat/budget-reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/budget-reservations")>()),
  reserveDollarBudget: async () => ({ allowed: true, reservation: null }),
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

import { BUILDER_INCOMPLETE_TEXT, CHAT_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { CUTS, PROVIDERS, providerModel, type Reply } from "./helpers/provider-endings";

type Chunk = { type: string; delta?: string; finishReason?: string };

const ask = () =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "chat-1",
        messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] }],
        mode: "fast",
      }),
    }),
  );

async function run() {
  const res = await ask();
  const chunks = (await res.text())
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice(6)) as Chunk);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = mocks.saveMessage.mock.calls.map(([message]) => message).filter((message) => message.role === "assistant");
  return { chunks, shown: chunks.map((chunk) => chunk.delta ?? "").join("\n"), saved };
}

const script = (provider: (typeof PROVIDERS)[number], replies: Reply[]) => {
  const scripted = providerModel(provider, replies);
  mocks.model = scripted.model;
  mocks.provider = provider;
  return scripted;
};

const page = (title: string) =>
  `<quill-artifact>${JSON.stringify({
    artifactVersion: 1,
    artifact: {
      type: "page",
      title,
      payload: { html: `<!doctype html><html><head><style>body{color:red}</style></head><body><h1>${title}</h1></body></html>` },
    },
  })}</quill-artifact>`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.saveMessage.mockReset();
  mocks.canvasBuildIntent = false;
  mocks.signedIn = true;
  mocks.tools = {};
  for (const method of ["info", "log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

describe.each(PROVIDERS)("chat answers from %s", (provider) => {
  it("shows and saves a complete answer with no notice", async () => {
    script(provider, [{ text: "The whole answer.", ending: "complete" }]);
    const { chunks, shown, saved } = await run();
    expect(shown).not.toContain("incomplete");
    expect(chunks.at(-1)).toMatchObject({ type: "finish", finishReason: "stop" });
    expect(saved).toEqual([
      expect.objectContaining({ content: "The whole answer.", parts: [{ type: "text", text: "The whole answer." }] }),
    ]);
  });

  it.each(CUTS)("ending %s: shows and saves the partial answer with its notice", async (ending, reason) => {
    script(provider, [{ text: "Half an ans", ending }]);
    const { shown, saved } = await run();
    const notice = CHAT_INCOMPLETE_TEXT[reason];
    expect(shown).toContain("Half an ans");
    expect(shown.split(notice)).toHaveLength(2);
    expect(saved).toEqual([
      expect.objectContaining({
        content: `Half an ans\n\n${notice}`,
        parts: [
          { type: "text", text: "Half an ans" },
          { type: "text", text: notice },
        ],
      }),
    ]);
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
  });
});

describe.each(PROVIDERS)("page builder with %s", (provider) => {
  beforeEach(() => {
    mocks.canvasBuildIntent = true;
  });

  it.each(CUTS)("draft ending %s: stops after one call and saves the notice, no artifact", async (ending, reason) => {
    const { calls } = script(provider, [{ text: page("Half").slice(0, 120), ending }]);
    const { shown, saved } = await run();
    const notice = BUILDER_INCOMPLETE_TEXT[reason];
    expect(calls).toHaveLength(1);
    expect(shown.trim()).toBe(notice);
    expect(saved).toEqual([expect.objectContaining({ content: notice })]);
    expect(mocks.createArtifactVersion).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
  });

  it.each(CUTS)("rewrite ending %s: keeps the complete draft, even if the cut text parses", async (ending) => {
    const { calls } = script(provider, [
      { text: page("Draft"), ending: "complete" },
      { text: "- bigger title", ending: "complete" },
      { text: page("Rewrite"), ending },
    ]);
    const { shown } = await run();
    expect(calls).toHaveLength(3);
    expect(shown).toContain("<h1>Draft</h1>");
    expect(shown).not.toContain("Rewrite");
    expect(mocks.createArtifactVersion).toHaveBeenCalledWith(expect.objectContaining({ title: "Draft" }));
  });
});

describe("chat: other ways an answer ends", () => {
  it("Apex/Hermes text-only path: a cut answer carries the notice", async () => {
    mocks.model = providerModel("openrouter", [{ text: "Here is the first half of the list.", ending: "length" }]).model;
    mocks.provider = "apex";
    const { shown, saved } = await run();
    expect(shown).toContain(CHAT_INCOMPLETE_TEXT.length);
    expect(saved[0].parts.at(-1)).toEqual({ type: "text", text: CHAT_INCOMPLETE_TEXT.length });
  });

  it("a call refused by the provider before any text shows the notice", async () => {
    mocks.provider = "google";
    mocks.model = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error("quota details");
      },
    });
    const { shown } = await run();
    expect(shown).toContain(CHAT_INCOMPLETE_TEXT.error);
    expect(shown).not.toContain("quota details");
  });

  it("the step limit is not a finished answer", async () => {
    mocks.provider = "google";
    let call = 0;
    mocks.tools = {
      lookup: tool({
        inputSchema: jsonSchema<{ q: string }>({ type: "object", properties: { q: { type: "string" } } }),
        execute: async ({ q }) => ({ found: q }),
      }),
    };
    mocks.model = new MockLanguageModelV4({
      doStream: async () => {
        call += 1;
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "stream-start", warnings: [] },
              { type: "tool-call", toolCallId: `c${call}`, toolName: "lookup", input: JSON.stringify({ q: `page ${call}` }) },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: undefined },
                usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
              },
            ] as never[],
          }),
        };
      },
    });
    const { shown, saved } = await run();
    expect(call).toBe(5);
    expect(shown).toContain(CHAT_INCOMPLETE_TEXT["step-limit"]);
    expect(saved).toEqual([expect.objectContaining({ content: CHAT_INCOMPLETE_TEXT["step-limit"] })]);
  });
});

describe("an answer that cannot be saved", () => {
  it.each(["chat", "text-only", "builder"])("still has its cost recorded (%s)", async (path) => {
    script("google", path === "builder"
      ? [{ text: page("Draft").slice(0, 120), ending: "length" }]
      : [{ text: "The whole answer.", ending: "complete" }]);
    mocks.canvasBuildIntent = path === "builder";
    if (path === "text-only") mocks.provider = "apex";
    mocks.saveMessage.mockImplementation(async ({ role }) => {
      if (role === "assistant") throw new Error("the chat was deleted");
      return { id: "row-1" };
    });
    await run();
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ role: "assistant" }));
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
  });
});

describe("an answer the reader stops", () => {
  /** An answer in slow pieces; `sent` counts the ones the model really gave. */
  function slowModel() {
    const words = Array.from({ length: 20 }, (_, i) => `word${i} `);
    const state = { sent: 0, words };
    mocks.model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunkDelayInMs: 2,
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            ...words.map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
            { type: "text-end", id: "t" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "STOP" },
              usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 20, text: 20, reasoning: undefined },
              },
            },
          ],
        }).pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              if (chunk.type === "text-delta") state.sent += 1;
              controller.enqueue(chunk);
            },
          }),
        ),
      }),
    });
    return state;
  }

  async function stopAfterFirstPiece() {
    const reader = (await ask()).body!.getReader();
    await reader.read();
    // Not awaited: it settles only once the other reading of the answer ends too.
    void reader.cancel();
  }

  it("still ends, so its real cost is saved once", async () => {
    const state = slowModel();
    await stopAfterFirstPiece();
    expect(state.sent).toBeLessThan(state.words.length);
    await vi.waitFor(() => expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1));
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", usage: expect.objectContaining({ inputTokens: 10, outputTokens: 20 }) }),
    );
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ role: "assistant", content: state.words.join("").trim() }));
  });

  it("stays the answer to its own question when a new message is sent while it ends", async () => {
    let row = 0;
    mocks.saveMessage.mockImplementation(async () => ({ id: `row-${++row}` }));
    slowModel();
    await stopAfterFirstPiece();
    script("google", [{ text: "The second answer.", ending: "complete" }]);
    await (await ask()).text();
    await vi.waitFor(() => expect(mocks.recordModelUsage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(mocks.saveMessage).toHaveBeenCalledTimes(4));

    const saved = mocks.saveMessage.mock.calls.map(([message]) => message);
    expect(saved.slice(0, 2).map((message) => message.role)).toEqual(["user", "user"]);
    expect(saved.find((message) => message.content.startsWith("word0"))).toMatchObject({ answerTo: "row-1" });
    expect(saved.find((message) => message.content === "The second answer.")).toMatchObject({ answerTo: "row-2" });
  });

  it("stays under its own question in the page builder too", async () => {
    let row = 0;
    mocks.saveMessage.mockImplementation(async () => ({ id: `row-${++row}` }));
    mocks.canvasBuildIntent = true;
    slowModel();
    void (await ask()).body!.cancel();
    script("google", [{ text: page("Second").slice(0, 120), ending: "length" }]);
    await (await ask()).text();
    await vi.waitFor(() => expect(mocks.recordModelUsage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(mocks.saveMessage).toHaveBeenCalledTimes(4));

    const saved = mocks.saveMessage.mock.calls.map(([message]) => message);
    expect(saved.slice(0, 2).map((message) => message.role)).toEqual(["user", "user"]);
    expect(saved.find((message) => message.role === "assistant" && message.content.includes("word0"))).toMatchObject({ answerTo: "row-1" });
    expect(saved.find((message) => message.content === BUILDER_INCOMPLETE_TEXT.length)).toMatchObject({ answerTo: "row-2" });
  });

  it("is not carried on for a guest, who has no budget", async () => {
    mocks.signedIn = false;
    const state = slowModel();
    await stopAfterFirstPiece();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(state.sent).toBeLessThan(state.words.length);
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });
});
