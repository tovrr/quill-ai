import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  evaluateChatAccess: vi.fn(),
  resolveModelForMode: vi.fn(),
  resolveUserEntitlements: vi.fn(),
  countUserMessagesToday: vi.fn(),
  session: null as null | { user: { id: string; email: string } },
  decideCanvasIntent: vi.fn(),
  evaluatePolicyRuntime: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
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
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  countUserMessagesToday: mocks.countUserMessagesToday,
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
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: mocks.evaluateChatAccess }));
vi.mock("@/lib/chat/canvas-intent", () => ({ decideCanvasIntent: mocks.decideCanvasIntent }));
vi.mock("@/lib/chat/policy-runtime", () => ({ evaluatePolicyRuntime: mocks.evaluatePolicyRuntime }));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 50_000,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: mocks.resolveModelForMode,
  getDailyLimitForMode: (mode: string) => ({ fast: 80, thinking: 40, advanced: 120 })[mode] ?? 0,
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.buildTwoPassBuilderStream }));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { maxDuration, POST } from "@/app/api/chat/route";
import { BUILD_FAILED_TEXT } from "@/lib/chat/failed-creation";

const chatRequest = (text: string, body: Record<string, unknown> = {}) =>
  new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "fast", messages: [{ id: "u1", role: "user", parts: [{ type: "text", text }] }], ...body }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = null;
  mocks.buildTwoPassBuilderStream.mockImplementation(() => emptyStream());
  mocks.evaluatePolicyRuntime.mockImplementation(async (input: { inferredCanvasBuildIntent: boolean }) => ({
    killer: null,
    policyWarnings: [],
    effectiveWebSearchRequested: false,
    canvasBuildIntent: input.inferredCanvasBuildIntent,
    sandboxStatus: null,
    canRunCode: false,
  }));
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: false, userTier: "free" });
  mocks.resolveModelForMode.mockResolvedValue({ model: {}, modelId: "fake-model", provider: "google" });
});

describe("chat route: chat or Canvas", () => {
  it("answers in the chat when decideCanvasIntent says so, against the word rule", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: false, textInCanvas: false });
    expect((await POST(chatRequest("Je veux le site de la mairie"))).status).toBe(200);
    expect(mocks.buildTwoPassBuilderStream).not.toHaveBeenCalled();
    expect(mocks.streamText).toHaveBeenCalledOnce();
  });

  it.each([true, false])("builds, with the document format allowed only for a text (%s)", async (textInCanvas) => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas });
    await POST(chatRequest("N'oublie pas de le mettre dans le canvas"));
    const { systemPrompt } = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(systemPrompt.includes("Document artifact requirements:")).toBe(textInCanvas);
  });

  describe("the kind of project, when the user picked none", () => {
    const promptFor = async (text: string, body: Record<string, unknown> = {}) => {
      mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas: false });
      await POST(chatRequest(text, body));
      return mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0].systemPrompt as string;
    };
    const REACT = "React app requirements";
    const NEXT = "Next.js bundle requirements";
    const APP_IS_REACT = "with no technology named, use type=react-app";
    const ASKED_REACT = "The user asks for React: use type=react-app";

    it.each(["Build an expense tracker app", "Crée une application de suivi des dépenses"])("is React for a new app: %s", async (text) => {
      const prompt = await promptFor(text);
      expect(prompt).toContain(APP_IS_REACT);
      expect(prompt).toContain(REACT);
      expect(prompt).not.toContain(NEXT);
    });

    it("is React when the user names it, for a landing page too", async () => {
      const prompt = await promptFor("Build a React landing page with Tailwind and animations...");
      expect(prompt).toContain(ASKED_REACT);
      expect(prompt).toContain(REACT);
      expect(prompt).not.toContain(NEXT);
    });

    it("stays Next.js on request", async () => {
      const prompt = await promptFor("Build a Next.js to-do app");
      expect(prompt).toContain(NEXT);
      for (const text of [APP_IS_REACT, ASKED_REACT, REACT]) expect(prompt).not.toContain(text);
    });

    it("stays a page for a site, and for a word that only contains react", async () => {
      for (const text of ["Build a landing page for a dentist", "Build a website about chemical reactions"]) {
        const prompt = await promptFor(text);
        for (const rule of [APP_IS_REACT, ASKED_REACT, REACT, NEXT]) expect(prompt, text).not.toContain(rule);
      }
    });

    it("keeps the kind of the creation that is open", async () => {
      const open = (lastArtifactType: string) => promptFor("Add a dark mode button", { builderSession: { lastArtifactType } });
      const page = await open("page");
      for (const rule of [APP_IS_REACT, REACT, NEXT]) expect(page).not.toContain(rule);
      expect(await open("react-app")).toContain(REACT);
      expect(await open("nextjs-bundle")).toContain(NEXT);
    });
  });

  describe("after a build that failed", () => {
    const conversation = (answer: string) => ({
      messages: [
        ["user", "Build a Next.js app"],
        ["assistant", answer],
        ["user", "Build it again"],
      ].map(([role, text], index) => ({ id: `m${index}`, role, parts: [{ type: "text", text }] })),
    });
    beforeEach(async () => {
      const real = await vi.importActual<typeof import("@/lib/chat/canvas-intent")>("@/lib/chat/canvas-intent");
      mocks.decideCanvasIntent.mockImplementation(real.decideCanvasIntent);
    });

    it("builds the same kind of project again", async () => {
      await POST(chatRequest("", conversation(BUILD_FAILED_TEXT)));
      expect(mocks.decideCanvasIntent).toHaveBeenLastCalledWith(expect.objectContaining({ openArtifact: "nextjs-bundle" }));
      expect(mocks.buildTwoPassBuilderStream).toHaveBeenCalledOnce();
      expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain("Next.js bundle requirements");
      expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain("The previous build failed");
      expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain('"Build a Next.js app"');
      expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].userInput).toBe("Build a Next.js app\n\nAfter that build failed: Build it again");
      expect(mocks.streamText).not.toHaveBeenCalled();
    });

    it("answers a new request in the chat, not the one that failed", async () => {
      const { messages } = conversation(BUILD_FAILED_TEXT);
      messages[2].parts[0].text = "Explain how sourdough works";
      await POST(chatRequest("", { messages }));
      expect(mocks.buildTwoPassBuilderStream).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.streamText.mock.calls[0][0])).toContain("This request is closed");
      expect(JSON.stringify(mocks.streamText.mock.calls[0][0])).not.toContain(BUILD_FAILED_TEXT);
    });

    it("stays in the chat when the last answer was an ordinary one", async () => {
      await POST(chatRequest("", conversation("Next.js is a framework.")));
      expect(mocks.buildTwoPassBuilderStream).not.toHaveBeenCalled();
      expect(mocks.streamText).toHaveBeenCalledOnce();
    });
  });

  it("does not speak of a failed build when a creation is open, or for a first request", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas: false });
    for (const body of [{}, { builderSession: { lastArtifactType: "page" } }]) await POST(chatRequest("The page is blank", body));
    expect(mocks.buildTwoPassBuilderStream).toHaveBeenCalledTimes(2);
    for (const [{ systemPrompt }] of mocks.buildTwoPassBuilderStream.mock.calls) expect(systemPrompt).not.toContain("The previous build failed");
  });

  it("gives the builder its time limits, well inside those of the platform", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas: false });
    const before = Date.now();
    await POST(chatRequest("Build a site"));
    const { deadlineAt, improveUntil } = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(improveUntil).toBeGreaterThan(before + 60_000);
    expect(deadlineAt).toBeGreaterThan(improveUntil);
    expect(deadlineAt).toBeLessThan(Date.now() + maxDuration * 1000 - 10_000);
  });

  it("tells it a guest from an account", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: false, textInCanvas: false });
    await POST(chatRequest("Build a site"));
    expect(mocks.decideCanvasIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "Build a site", user: null, targetChosen: false, continuesAnswer: false }),
    );
    mocks.session = { user: { id: "user-1", email: "user-1@example.test" } };
    await POST(chatRequest("Build a site"));
    expect(mocks.decideCanvasIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({ user: { id: "user-1", email: "user-1@example.test" }, requestedMode: "fast" }),
    );
  });

  it("tells it that the user chose a format", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: false, textInCanvas: false });
    await POST(chatRequest("Bees", { builderTarget: "page" }));
    expect(mocks.decideCanvasIntent).toHaveBeenLastCalledWith(expect.objectContaining({ targetChosen: true }));
  });

  it("tells it that the request carries on an answer that waited for an approval", async () => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: false, textInCanvas: false });
    const approved = {
      type: "dynamic-tool",
      toolName: "demo_send",
      toolCallId: "call-1",
      state: "approval-responded",
      input: {},
      approval: { id: "approval-1", approved: true },
    };
    await POST(
      chatRequest("", {
        messages: [
          { id: "u1", role: "user", parts: [{ type: "text", text: "Send the page" }] },
          { id: "a1", role: "assistant", parts: [approved] },
        ],
      }),
    );
    expect(mocks.decideCanvasIntent).toHaveBeenLastCalledWith(expect.objectContaining({ continuesAnswer: true }));
  });
});
