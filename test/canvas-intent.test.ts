import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  resolveIntentModel: vi.fn(),
  reserveDollarBudget: vi.fn(),
  releaseBudget: vi.fn(),
  recordModelUsage: vi.fn(),
  hasRoomForMessage: vi.fn(),
}));

vi.mock("ai", () => ({ generateText: mocks.generateText }));
vi.mock("@/lib/chat/access-gates", () => ({ hasRoomForMessage: mocks.hasRoomForMessage }));
vi.mock("@/lib/chat/model-selection", () => ({ resolveIntentModel: mocks.resolveIntentModel }));
vi.mock("@/lib/chat/budget-reservations", () => ({
  reserveDollarBudget: mocks.reserveDollarBudget,
  releaseBudget: mocks.releaseBudget,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));

import { detectBuildIntent } from "@/lib/chat/build-intent";
import { decideCanvasIntent, isAmbiguous } from "@/lib/chat/canvas-intent";
import { FOR_THE_CANVAS, PAGES, RULE_MISSES, TEXTS } from "./helpers/build-intent-sentences";

const reservation = { key: "budget:user:u1:x" };
// The word rule says "build" here, and is wrong.
const TOWN_HALL = "Je veux le site de la mairie";

const decide = (over: Partial<Parameters<typeof decideCanvasIntent>[0]> = {}) =>
  decideCanvasIntent({
    text: TOWN_HALL,
    targetChosen: false,
    continuesAnswer: false,
    user: { id: "u1", email: "u1@example.test" },
    requestedMode: "auto",
    requestId: "r1",
    ...over,
  });
const answers = (text: string) => mocks.generateText.mockResolvedValue({ text, usage: { inputTokens: 500, outputTokens: 1 } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NIRLO_CANVAS_INTENT_MODEL_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.hasRoomForMessage.mockResolvedValue({ allowed: true, userTier: "free" });
  mocks.resolveIntentModel.mockReturnValue({ model: {}, provider: "google", modelId: "gemini-2.5-flash-lite" });
  mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation });
  mocks.releaseBudget.mockResolvedValue(undefined);
  mocks.recordModelUsage.mockResolvedValue(undefined);
  answers("CHAT");
});

describe("which messages the small model sees", () => {
  it.each(RULE_MISSES)("$text", ({ text, open, expected }) => {
    expect(isAmbiguous(text, open)).toBe(true);
    // Still wrong with the word rule: when one is fixed there, move it to the other lists.
    expect(detectBuildIntent(text, open)).toBe(expected !== "canvas");
  });

  it("every message the word rule builds", () => {
    for (const text of [...PAGES, ...FOR_THE_CANVAS]) expect(isAmbiguous(text), text).toBe(true);
  });

  it("not an ordinary question", () => {
    for (const text of ["Quelle est la capitale du Japon ?", "Make a 7-day meal plan", "Write a guide on bread"]) {
      expect(isAmbiguous(text), text).toBe(false);
    }
    expect(TEXTS.some((text) => !isAmbiguous(text))).toBe(true);
  });

  it("not what the Regenerate buttons send", () => {
    expect(isAmbiguous("Refine the current page artifact.\nRegenerate only the hero section.", "page")).toBe(false);
  });
});

describe("the word rule decides alone, without a call", () => {
  it.each([
    ["switched off", {}, "false"],
    ["not set", {}, ""],
    ["a guest", { user: null }, "true"],
    ["a format chosen by the user", { targetChosen: true }, "true"],
  ])("%s", async (_name, over, enabled) => {
    vi.stubEnv("NIRLO_CANVAS_INTENT_MODEL_ENABLED", enabled);
    expect(await decide(over)).toEqual({ build: true, textInCanvas: false });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.reserveDollarBudget).not.toHaveBeenCalled();
  });

  it("an ordinary question, and no text", async () => {
    expect((await decide({ text: "Quelle est la capitale du Japon ?" })).build).toBe(false);
    expect((await decide({ text: null })).build).toBe(false);
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("no model available", async () => {
    mocks.resolveIntentModel.mockReturnValue(null);
    expect((await decide()).build).toBe(true);
    expect(mocks.reserveDollarBudget).not.toHaveBeenCalled();
  });

  it("a message that a limit will refuse", async () => {
    mocks.hasRoomForMessage.mockResolvedValue({ allowed: false, userTier: "free" });
    expect((await decide()).build).toBe(true);
    expect(mocks.reserveDollarBudget).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("budget spent", async () => {
    mocks.reserveDollarBudget.mockResolvedValue({ allowed: false, reservation: null });
    expect((await decide()).build).toBe(true);
    expect(mocks.generateText).not.toHaveBeenCalled();
  });
});

describe("the small model decides", () => {
  it.each([
    ["CHAT", { build: false, textInCanvas: false }],
    ["BUILD", { build: true, textInCanvas: false }],
    ["Text.\n", { build: true, textInCanvas: true }],
  ])("%s", async (word, expected) => {
    answers(word);
    expect(await decide()).toEqual(expected);
  });

  it("counts its cost in the user's budget", async () => {
    mocks.hasRoomForMessage.mockResolvedValue({ allowed: true, userTier: "pro" });
    await decide();
    const [userId, tier, cost] = mocks.reserveDollarBudget.mock.calls[0];
    expect([userId, tier]).toEqual(["u1", "pro"]);
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeLessThan(0.0002);
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", feature: "canvas-intent", budgetTier: "pro", reservation, model: "gemini-2.5-flash-lite" }),
    );
  });

  it("says what is open, and cuts a long message", async () => {
    await decide({ text: `START ${"x".repeat(20_000)} END`, openArtifact: "page" });
    const { prompt } = mocks.generateText.mock.calls[0][0];
    expect(prompt).toContain('a creation of type "page"');
    expect(prompt).toContain("START");
    expect(prompt).toContain("END");
    expect(prompt.length).toBeLessThan(2_300);
  });

  it("keeps the second half of an answer in the chat, without a call", async () => {
    expect((await decide({ continuesAnswer: true })).build).toBe(false);
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("logs the decision, never the message", async () => {
    await decide();
    const logged = JSON.stringify(vi.mocked(console.info).mock.calls);
    expect(logged).toContain('"outcome":"chat"');
    expect(logged).not.toContain("mairie");
  });
});

describe("falls back to the word rule", () => {
  it("on an answer that is not one of the three words, whose cost still counts", async () => {
    for (const answer of ["", "I think it is CHAT or BUILD", "CHATEAU"]) {
      answers(answer);
      expect((await decide()).build, answer).toBe(true);
    }
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(3);
  });

  it("on an error, and releases the reservation", async () => {
    mocks.generateText.mockRejectedValue(new Error("quota: Je veux le site de la mairie"));
    expect((await decide()).build).toBe(true);
    expect(mocks.releaseBudget).toHaveBeenCalledWith(reservation);
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("mairie");
  });

  it("after one second, without a retry, and counts the cost Google may bill", async () => {
    mocks.generateText.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((_resolve, reject) => abortSignal.addEventListener("abort", () => reject(abortSignal.reason))),
    );
    const startedAt = Date.now();
    expect((await decide()).build).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.generateText.mock.calls[0][0].maxRetries).toBe(0);
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(
      expect.objectContaining({ reservation, usage: { inputTokens: expect.any(Number), outputTokens: 8 } }),
    );
    expect(mocks.releaseBudget).not.toHaveBeenCalled();
  });
});

it("tells the small model that a problem with the open page is a repair", async () => {
  vi.stubEnv("NIRLO_CANVAS_INTENT_MODEL_ENABLED", "true");
  answers("BUILD");
  expect(await decide({ text: "The preview is blank", openArtifact: "page" })).toEqual({ build: true, textInCanvas: false });
  const { system, prompt } = mocks.generateText.mock.calls[0][0];
  expect(system).toMatch(/- BUILD:.*reports a problem with it/);
  expect(system).toMatch(/- CHAT:.*a problem is gone/);
  expect(prompt).toContain('type "page"');
});
