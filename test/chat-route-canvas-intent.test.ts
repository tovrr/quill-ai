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
import { FIX_PREVIEW_ERROR_TEXT, fixPreviewErrorPrompt, previewErrorRequest } from "@/lib/builder/preview-error";
import { FACT_RULES, NAME_RULE, PROJECT_FILES_RULE } from "@/lib/builder/request-rules";
import { NEXT_FILES_RULE } from "@/lib/builder/tagged-files";
import { asksForTextInCanvas } from "@/lib/chat/build-intent";
import { BUILD_FAILED_TEXT } from "@/lib/chat/failed-creation";
import { saveMessage } from "@/lib/data/db-helpers";
import * as budgets from "@/lib/chat/budget-reservations";
import { PAGE_TO_CHECK_TEXT } from "@/lib/agent/incomplete-answer";
import { OPEN_PAGE_RULES } from "@/lib/builder/open-page-rules";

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

  it.each(["auto", "page", "react-app", "nextjs-bundle"])("says what to do with a fact the user did not give (%s)", async (builderTarget) => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas: false });
    await POST(chatRequest("Build a landing page for a bike repair shop", { builderTarget }));
    const { systemPrompt, modelMessages, userInput } = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    expect(modelMessages.at(-1).content.at(-1).text).toBe(`\n\n${FACT_RULES}`);
    // The next passes get the instructions and the request alone: there a fact given earlier would look unknown.
    expect(systemPrompt + userInput).not.toContain(FACT_RULES);
  });

  describe("a message that no word rule reads as a change", () => {
    const PAGE = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","title":"Shop","payload":{"html":"<p>Prix à indiquer</p>"}}}</quill-artifact>';
    const message = (role: string, text: string) => ({ id: `${role}-${text.length}`, role, parts: [{ type: "text", text }] });
    const ask = async (text: string, lastArtifactType?: string, answer = PAGE) => {
      await POST(chatRequest(text, { builderSession: { lastArtifactType }, messages: [message("user", "Un site"), message("assistant", answer), message("user", text)] }));
      return mocks.streamText.mock.calls.at(-1)![0];
    };
    beforeEach(() => mocks.decideCanvasIntent.mockResolvedValue({ build: false, textInCanvas: false }));

    it("lets the model decide, with the page and the fact rules, and time for a whole page", async () => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      const { messages, system } = await ask("Mon numéro est le 02 123 45 67", "page");
      expect(mocks.buildTwoPassBuilderStream).not.toHaveBeenCalled();
      expect(JSON.stringify(messages)).toContain("Prix à indiquer</p>");
      expect(messages.at(-1).content.map((part: { text: string }) => part.text)).toEqual(["Mon numéro est le 02 123 45 67", `\n\n${OPEN_PAGE_RULES}`]);
      expect(system).not.toContain(OPEN_PAGE_RULES);
      const longest = Math.max(...timeout.mock.calls.map(([ms]) => ms));
      expect(longest).toBeGreaterThan(100_000);
      expect(longest).toBeLessThanOrEqual(120_000);
    });

    it("keeps a page in which a price was filled, and asks to check it", async () => {
      vi.mocked(saveMessage).mockClear();
      mocks.session = { user: { id: "u1", email: "a@example.com" } };
      const withPrice = (price: string) => PAGE.replace("Prix à indiquer", price);
      const sent = async (answer: string) => {
        mocks.streamText.mockImplementationOnce((params) => {
          params.onChunk({ chunk: { type: "text-delta", text: answer } });
          const chunks = [{ type: "start-step" }, { type: "text-delta", id: "0", delta: answer }, { type: "finish-step" }, { type: "finish", finishReason: "stop" }];
          return { toUIMessageStream: () => new ReadableStream({ start: (c) => (chunks.forEach((chunk) => c.enqueue(chunk)), c.close()) }) };
        });
        const messages = [message("user", "Un site"), message("assistant", withPrice("[Prix]")), message("user", "Passe le vert en orange")];
        const response = await POST(chatRequest("", { builderSession: { lastArtifactType: "page" }, messages }));
        const { onFinish } = mocks.streamText.mock.calls.at(-1)![0];
        await onFinish({ text: answer, finishReason: "stop", steps: [{}], content: [], totalUsage: {} });
        return { shown: await response.text(), saved: vi.mocked(saveMessage).mock.calls.at(-1)![0].parts };
      };
      const filled = await sent(withPrice("49 €"));
      expect(filled.shown).toContain("49 €");
      expect(filled.shown).toContain(PAGE_TO_CHECK_TEXT);
      expect(filled.saved).toEqual([withPrice("49 €"), PAGE_TO_CHECK_TEXT].map((text) => ({ type: "text", text })));
      const kept = await sent(withPrice("[Prix]"));
      expect(kept.shown).not.toContain(PAGE_TO_CHECK_TEXT);
      expect(kept.saved).toHaveLength(1);
    });

    it("asks to check it on a provider that only gives text too", async () => {
      mocks.resolveModelForMode.mockResolvedValue({ model: {}, modelId: "apex:fast", provider: "apex" });
      const withPrice = (price: string) => PAGE.replace("Prix à indiquer", price);
      const shown = async (answer: string) => {
        mocks.streamText.mockImplementationOnce(() => ({
          textStream: (async function* () { yield answer; })(),
          finishReason: Promise.resolve("stop"),
          steps: Promise.resolve([{}]),
          usage: Promise.resolve({}),
          providerMetadata: Promise.resolve({}),
        }));
        const messages = [message("user", "Un site"), message("assistant", withPrice("[Prix]")), message("user", "Passe le vert en orange")];
        return (await POST(chatRequest("", { builderSession: { lastArtifactType: "page" }, messages }))).text();
      };
      expect(await shown(withPrice("49 €"))).toContain(PAGE_TO_CHECK_TEXT);
      expect(await shown(withPrice("[Prix]"))).not.toContain(PAGE_TO_CHECK_TEXT);
    });

    it("reserves the cost of a whole page", async () => {
      const estimate = vi.spyOn(budgets, "estimateCallCostUsd");
      await ask("Mon numéro est le 02 123 45 67", "page", PAGE.replace("Prix", "x".repeat(9_000)));
      expect(estimate.mock.calls.at(-1)![0].extraOutputTokens).toBeGreaterThan(3_000);
      await ask("Mon numéro est le 02 123 45 67", "react-app");
      expect(estimate.mock.calls.at(-1)![0].extraOutputTokens).toBe(0);
    });

    it.each([
      ["no creation open", undefined, PAGE],
      ["an app open", "react-app", PAGE],
      ["a page that left the context", "page", "Voilà"],
    ])("changes nothing with %s", async (_name, type, answer) => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      expect(JSON.stringify((await ask("Mon numéro est le 02 123 45 67", type, answer)).messages)).not.toContain("has a page open");
      expect(Math.max(0, ...timeout.mock.calls.map(([ms]) => ms))).toBeLessThanOrEqual(60_000);
    });
  });

  it.each([
    ["react-app", true],
    ["nextjs-bundle", false],
  ])("gives the advice about a preview error to every pass, and in the message (%s)", async (lastArtifactType, isReactApp) => {
    mocks.decideCanvasIntent.mockResolvedValue({ build: true, textInCanvas: false });
    const text = previewErrorRequest(FIX_PREVIEW_ERROR_TEXT, "x is not defined");
    const advice = fixPreviewErrorPrompt(text, isReactApp);
    await POST(chatRequest(text, { builderSession: { lastArtifactType } }));
    const { systemPrompt, modelMessages, userInput, openCreation } = mocks.buildTwoPassBuilderStream.mock.calls[0][0];
    // The builder changes a project only when it is the one the user has open.
    expect(openCreation).toMatchObject({ lastArtifactType });
    expect(systemPrompt).toContain(advice);
    expect(modelMessages.at(-1).content.map((part: { text: string }) => part.text).join("")).toBe(`${text}\n\n${advice}`);
    expect(userInput).toBe(text);

    await POST(chatRequest("Make the title bigger", { builderSession: { lastArtifactType } }));
    const other = mocks.buildTwoPassBuilderStream.mock.calls[1][0];
    expect(JSON.stringify([other.systemPrompt, other.modelMessages])).not.toContain("quotes an error");
  });

  describe("the kind of project, when the user picked none", () => {
    const REACT = "React app requirements";
    const NEXT = "Next.js bundle requirements";
    const CHOOSE = "How to choose the type:";
    type Turn = [role: string, text: string];
    const rulesOf = async (turns: Turn[], body: Record<string, unknown> = {}) => {
      const messages = turns.map(([role, text], index) => ({ id: `m${index}`, role, parts: [{ type: "text", text }] }));
      await POST(chatRequest("", { messages, ...body }));
      const { systemPrompt } = mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0];
      return [CHOOSE, REACT, NEXT].filter((rule) => systemPrompt.includes(rule));
    };
    const retry = (request: string, last: string): Turn[] => [["user", request], ["assistant", BUILD_FAILED_TEXT], ["user", last]];

    const promptOf = async (turns: Turn[]) => {
      await rulesOf(turns);
      return mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0].systemPrompt;
    };

    beforeEach(() => {
      mocks.decideCanvasIntent.mockImplementation(async ({ text }) => ({ build: true, textInCanvas: asksForTextInCanvas(text) }));
    });

    it.each([
      "Build an expense tracker app",
      "Crée une application de suivi des dépenses",
      "Build a React landing page with Tailwind and animations...",
      // The model reads the rule with its exceptions: no list of words decides these.
      "Build an app in plain HTML, no React",
      "Build an app where the buttons react to a click",
    ])("lets the model choose between a page and a React app: %s", async (text) => {
      expect(await rulesOf([["user", text]])).toEqual([CHOOSE, REACT]);
      for (const last of ["Build it again", "The page is blank"]) expect(await rulesOf(retry(text, last)), last).toEqual([CHOOSE, REACT]);
    });

    it.each([
      ["Build a Next.js site", {}, [true, false]],
      ["Build a site", { builderTarget: "nextjs-bundle" }, [true, false]],
      ["Make the title bigger", { builderSession: { lastArtifactType: "nextjs-bundle" } }, [true, false]],
      ["Build a React app", {}, [false, true]],
      ["Build a React app", { builderTarget: "react-app" }, [false, true]],
      ["Build a counter with React or Next.js, as you like", {}, [true, true]],
    ])("asks for the files in tags for Next.js, in JSON for React: %s %j", async (text, body, expected) => {
      await rulesOf([["user", text]], body);
      const { systemPrompt } = mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0];
      expect([systemPrompt.includes(NEXT_FILES_RULE), systemPrompt.includes(PROJECT_FILES_RULE)]).toEqual(expected);
      expect(systemPrompt.includes("as valid JSON.")).toBe(!expected[0]);
    });

    it("changes nothing for Next.js, a landing page or a website", async () => {
      expect(await rulesOf([["user", "Build a Next.js to-do app"]])).toEqual([NEXT]);
      expect(await rulesOf(retry("Build a Next.js to-do app", "Build it again"))).toEqual([NEXT]);
      for (const text of ["Build a landing page for a dentist", "Build a website for my club"]) {
        expect(await rulesOf([["user", text]]), text).toEqual([]);
        expect(await rulesOf(retry(text, "Build it again")), text).toEqual([]);
      }
    });

    it("offers Next.js only to someone who may have asked for it", async () => {
      const allowed = async (turns: Turn[], body = {}) => {
        await rulesOf(turns, body);
        const { systemPrompt } = mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0];
        return /Only allowed artifact.type values are: [^.]*nextjs-bundle/.test(systemPrompt);
      };
      for (const text of ["Build an expense tracker app", "Build a React app", "Build a landing page for a dentist", "Crée un site pour mon club"]) {
        expect(await allowed([["user", text]]), text).toBe(false);
        expect(mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0].systemPrompt, text).not.toContain("nextjs-bundle");
      }
      const open = { builderSession: { lastArtifactType: "nextjs-bundle" } };
      expect(await allowed([["user", "Make the title bigger"]], open)).toBe(true);
      expect(await allowed(retry("Build a Next.js to-do app", "Build it again"))).toBe(true);
      expect(await allowed([["user", "Build an app"]], { builderTarget: "nextjs-bundle" })).toBe(true);
      expect(await allowed([["user", "Build an app"]], { userCustomization: { additionalInstructions: "I work with Next.js" } })).toBe(true);
      // Named earlier, or without its suffix: the model reads the rule.
      const earlier: Turn[] = [["user", "I like Next.js"], ["assistant", "Good choice."], ["user", "Build a to-do app"]];
      for (const turns of [earlier, [["user", "Build a to-do app with Next 16"]] as Turn[], [["user", "Build my next JS game"]] as Turn[]]) {
        expect(await rulesOf(turns)).not.toContain(NEXT);
        expect(await allowed(turns)).toBe(true);
        expect(mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0].systemPrompt).toContain("only when the user asks for Next.js");
      }
      for (const text of ["Crée une appli NextJS", "Build a next-js to-do app", "Build a nextjs14 app", "Next.js15 dashboard"]) {
        expect(await rulesOf([["user", text]]), text).toEqual([NEXT]);
        expect(await rulesOf(retry(text, "Build it again")), text).toEqual([NEXT]);
      }
    });

    it("gives the rule on the name for a new creation, not when one is open", async () => {
      const rule = NAME_RULE;
      const asks = async (turns: Turn[], body = {}) => {
        await rulesOf(turns, body);
        return mocks.buildTwoPassBuilderStream.mock.calls.at(-1)![0].systemPrompt.split(rule).length - 1;
      };
      const dentist = "Build a landing page for a dentist";
      for (const turns of [
        [["user", dentist]],
        retry(dentist, "Build it again"),
        retry("Build a React to-do app", "Build it again"),
        retry("Build a Next.js app", "Build it again"),
        retry("Build a Next.js app", dentist),
        retry("Write a report on bees in the canvas", dentist),
      ] as Turn[][]) {
        expect(await asks(turns), JSON.stringify(turns)).toBe(1);
      }
      for (const text of ["Write a report on bees in the canvas", "Écris un article sur React dans le canvas"]) {
        expect(await asks([["user", text]]), text).toBe(0);
        expect(await asks(retry(text, "Build it again")), text).toBe(0);
        // The user picked the format: it is a page, whatever the words say.
        expect(await asks([["user", text]], { builderTarget: "page" }), text).toBe(1);
      }
      // While a creation is open, nothing is added: the real model then dropped its brand name from a new page.
      for (const text of ["Make the title blue", "Create a contact page", dentist]) {
        expect(await asks([["user", text]], { builderSession: { lastArtifactType: "page" } }), text).toBe(0);
      }
    });

    it("changes nothing for a text in the Canvas that speaks of React or of an app", async () => {
      for (const text of [
        "Write a report comparing React and Vue in the canvas",
        "Écris un article sur React dans le canvas",
        "Write a plan for my app in the canvas",
      ]) {
        expect(await rulesOf([["user", text]]), text).not.toContain(CHOOSE);
        expect(await rulesOf(retry(text, "Build it again")), text).not.toContain(CHOOSE);
      }
    });

    it("chooses for a change after a failure as for the request that failed", async () => {
      for (const change of ["Make the title blue", "Mets le titre en bleu"]) {
        expect(await rulesOf(retry("Build a landing page for a dentist", change)), change).toEqual([]);
        expect(await rulesOf(retry("Build an expense tracker app", change)), change).toEqual([CHOOSE, REACT]);
        expect(await rulesOf(retry("Build a Next.js to-do app", change)), change).toEqual([NEXT]);
      }
      expect(await rulesOf(retry("Build a landing page for a dentist", "Do it with React"))).toEqual([CHOOSE, REACT]);
    });

    it("keeps a failed text in the Canvas a text", async () => {
      const rule = "Prefer type=document";
      for (const last of ["Make the title shorter", "Raccourcis le titre", "Build it again"]) {
        for (const text of ["Write a report on bees in the canvas", "Écris un article sur React dans le canvas"]) {
          const prompt = await promptOf(retry(text, last));
          expect(prompt, last).toContain(rule);
          expect(prompt, last).not.toContain(CHOOSE);
        }
      }
      expect(await promptOf(retry("Write a report on bees in the canvas", "Build an expense tracker app"))).not.toContain(rule);
    });

    it("reads an app asked for in the Canvas as an app, whatever sorted the message", async () => {
      for (const text of ["Build an expense tracker app in the canvas", "Crée une appli de recettes dans le canvas"]) {
        expect(await rulesOf([["user", text]]), text).toEqual([CHOOSE, REACT]);
        expect(await rulesOf(retry(text, "Build it again")), text).toEqual([CHOOSE, REACT]);
      }
    });

    it("keeps the type of a creation when a change to it failed", async () => {
      const page = JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "Dentist", payload: { html: "<!doctype html><html><body><h1>Dentist</h1></body></html>" } } });
      const turns: Turn[] = [
        ["user", "Build a portfolio site"],
        ["assistant", `<quill-artifact>${page}</quill-artifact>`],
        ["user", "Make the title blue"],
        ["assistant", BUILD_FAILED_TEXT],
      ];
      for (const last of ["Make the title red", "Make a bigger title and change the background", "Make a snake animation", "Mets le titre en rouge", "Build it again"]) expect(await rulesOf([...turns, ["user", last]]), last).toEqual([]);
      expect(await rulesOf([...turns, ["user", "Build an expense tracker app"]])).toEqual([CHOOSE, REACT]);
      // A whole new thing that failed is no change to that page, even when it names a part.
      for (const request of ["Make a quiz with a header", "Make a snake game with sidebar", "Make a portfolio with a header", "Create a quiz about color", "Make a better version of Tetris"]) {
        expect(await rulesOf([...turns.slice(0, 2), ["user", request], ["assistant", BUILD_FAILED_TEXT], ["user", "Build it again"]]), request).toEqual([CHOOSE, REACT]);
      }
    });

    it("reads a new request alone, also when only its words say that it is new", async () => {
      const report = "Write a report on bees in the canvas";
      expect(await rulesOf(retry(report, "Make a snake game"))).toEqual([CHOOSE, REACT]);
      expect(await rulesOf(retry(report, "Fais un jeu de serpent"))).toEqual([CHOOSE, REACT]);
      expect(await rulesOf(retry("Build a landing page for a dentist", "I want a contact form too"))).toEqual([]);
    });

    it("reads a change to a part of the failed creation with the request", async () => {
      const page = "Build a landing page for a dentist";
      for (const last of ["Make a bigger title and change the background", "Create a contact section and make the title blue", "Fais un titre plus grand et change la couleur du fond", "Make a game section", "Fais un jeu de couleurs plus doux", "I want a tracker for the orders on the page", "Make a darker version"]) {
        expect(await rulesOf(retry(page, last)), last).toEqual([]);
      }
      const rule = "Prefer type=document";
      for (const last of ["Make a shorter introduction and change the title", "Fais une introduction plus courte"]) {
        expect(await promptOf(retry("Write a report on bees in the canvas", last)), last).toContain(rule);
        expect(await rulesOf(retry("Write a report on bees in the canvas", last)), last).toEqual([]);
      }
    });

    it("chooses again for a new request after a failed one", async () => {
      expect(await rulesOf(retry("Build a landing page for a dentist", "Build an expense tracker app"))).toEqual([CHOOSE, REACT]);
      expect(await rulesOf(retry("Build a React app", "Build a landing page for a dentist"))).toEqual([]);
    });

    it("keeps the kind of the creation that is open, or that the user picked", async () => {
      const open = (lastArtifactType: string) => rulesOf([["user", "Add a dark mode button"]], { builderSession: { lastArtifactType } });
      expect(await open("page")).toEqual([]);
      expect(await open("document")).toEqual([]);
      expect(await open("react-app")).toEqual([REACT]);
      expect(await open("nextjs-bundle")).toEqual([NEXT]);
      expect(await rulesOf([["user", "Build an expense tracker app"]], { builderTarget: "page" })).toEqual([]);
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
      expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain(NAME_RULE);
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
