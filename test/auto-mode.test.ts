import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveUserEntitlements: vi.fn(),
  countUserMessagesToday: vi.fn(),
}));

vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/data/db-helpers", () => ({ countUserMessagesToday: mocks.countUserMessagesToday }));

import { chooseAutoMode, fallbackOrderFor, preferredModeFor, resolveAutoMode, type AutoModeSignals } from "@/lib/chat/auto-mode";
import type { ChatMode } from "@/lib/chat/model-selection";

function signals(text: string, extra: Partial<AutoModeSignals> = {}): AutoModeSignals {
  return { text, hasAttachments: false, buildIntent: false, ...extra };
}

const LIMITS: Record<ChatMode, number> = { fast: 80, thinking: 40, advanced: 120 };
const limitFor = (mode: ChatMode) => LIMITS[mode];

describe("preferredModeFor", () => {
  it("keeps short, simple messages on fast", () => {
    expect(preferredModeFor(signals("hello, what time is it in Tokyo?"))).toEqual({ preferred: "fast", reason: "simple" });
    expect(preferredModeFor(signals("Write a haiku about the sea"))).toMatchObject({ preferred: "fast" });
  });

  it("asks for thinking on reasoning words, in English and French", () => {
    for (const text of [
      "Compare Postgres and MySQL for my use case",
      "Why does my build fail on Vercel?",
      "Analyse ce contrat et dis-moi les risques",
      "Explique pourquoi le ciel est bleu",
      "Fais-le étape par étape",
      "Évalue ces deux options",
    ]) {
      expect(preferredModeFor(signals(text)), text).toEqual({ preferred: "thinking", reason: "reasoning" });
    }
  });

  it("does not match reasoning words inside other words", () => {
    expect(preferredModeFor(signals("Name a planet and an airplane"))).toMatchObject({ preferred: "fast" });
    expect(preferredModeFor(signals("Say whyever twice"))).toMatchObject({ preferred: "fast" });
  });

  it("asks for thinking on code and error dumps, not on prose words like class or import", () => {
    expect(preferredModeFor(signals("```ts\nconst x = 1\n```"))).toMatchObject({ preferred: "thinking" });
    expect(preferredModeFor(signals("TypeError: cannot read properties of undefined"))).toMatchObject({ preferred: "thinking" });
    expect(preferredModeFor(signals("Is first class worth it? Import taxes too?"))).toMatchObject({ preferred: "fast" });
  });

  it("asks for thinking with attachments or a medium-length message", () => {
    expect(preferredModeFor(signals("see this", { hasAttachments: true }))).toEqual({ preferred: "thinking", reason: "attachments" });
    expect(preferredModeFor(signals("x ".repeat(250)))).toEqual({ preferred: "thinking", reason: "long_input" });
  });

  it("asks for advanced on builds and very long messages", () => {
    expect(preferredModeFor(signals("make me a page", { buildIntent: true }))).toEqual({ preferred: "advanced", reason: "build" });
    expect(preferredModeFor(signals("y".repeat(1_501)))).toEqual({ preferred: "advanced", reason: "long_input" });
  });
});

describe("chooseAutoMode", () => {
  it("never leaves fast without paid access", () => {
    const build = signals("build it", { buildIntent: true });
    expect(chooseAutoMode(build, { canUsePaidModes: false }, limitFor)).toEqual({
      mode: "fast",
      preferred: "advanced",
      reason: "not_entitled",
    });
    expect(chooseAutoMode(signals("hi"), { canUsePaidModes: false }, limitFor)).toEqual({
      mode: "fast",
      preferred: "fast",
      reason: "simple",
    });
  });

  it("uses the preferred mode with paid access and quota left", () => {
    const decision = chooseAutoMode(signals("Why is this slow?"), { canUsePaidModes: true, usedToday: 3 }, limitFor);
    expect(decision).toEqual({ mode: "thinking", preferred: "thinking", reason: "reasoning" });
  });

  it("steps down to a mode whose daily limit is not reached", () => {
    // thinking is spent at 40, fast still has room until 80
    const decision = chooseAutoMode(signals("Why is this slow?"), { canUsePaidModes: true, usedToday: 45 }, limitFor);
    expect(decision).toEqual({ mode: "fast", preferred: "thinking", reason: "quota_fallback" });
  });

  it("moves up to a more capable mode when the cheaper ones are spent (between 80 and 119 messages)", () => {
    // fast is spent at 80 and thinking at 40, but advanced still has room until 120
    const simple = chooseAutoMode(signals("hi"), { canUsePaidModes: true, usedToday: 100 }, limitFor);
    expect(simple).toEqual({ mode: "advanced", preferred: "fast", reason: "quota_fallback" });

    const reasoning = chooseAutoMode(signals("Why is this slow?"), { canUsePaidModes: true, usedToday: 119 }, limitFor);
    expect(reasoning).toEqual({ mode: "advanced", preferred: "thinking", reason: "quota_fallback" });
  });

  it("tries the less capable modes before the more capable ones", () => {
    expect(fallbackOrderFor("advanced")).toEqual(["advanced", "thinking", "fast"]);
    expect(fallbackOrderFor("thinking")).toEqual(["thinking", "fast", "advanced"]);
    expect(fallbackOrderFor("fast")).toEqual(["fast", "thinking", "advanced"]);
  });

  it("keeps the preferred mode when every mode is spent, so the gate answers with its quota error", () => {
    const decision = chooseAutoMode(signals("Why?"), { canUsePaidModes: true, usedToday: 500 }, limitFor);
    expect(decision.mode).toBe("thinking");
  });
});

describe("resolveAutoMode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("makes no lookup for guests and gives them fast", async () => {
    const decision = await resolveAutoMode({
      userId: "guest",
      userEmail: "",
      shouldPersist: false,
      signals: signals("build", { buildIntent: true }),
    });
    expect(decision.mode).toBe("fast");
    expect(mocks.resolveUserEntitlements).not.toHaveBeenCalled();
    expect(mocks.countUserMessagesToday).not.toHaveBeenCalled();
  });

  it("gives fast to an account without paid access, without counting its messages", async () => {
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false });
    const decision = await resolveAutoMode({
      userId: "u1",
      userEmail: "u1@example.test",
      shouldPersist: true,
      signals: signals("Compare these plans"),
    });
    expect(decision.mode).toBe("fast");
    expect(mocks.countUserMessagesToday).not.toHaveBeenCalled();
  });

  it("uses entitlement and today's count for a paid account", async () => {
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });
    mocks.countUserMessagesToday.mockResolvedValue(2);
    const decision = await resolveAutoMode({
      userId: "u2",
      userEmail: "u2@example.test",
      shouldPersist: true,
      signals: signals("make a page", { buildIntent: true }),
    });
    expect(decision.mode).toBe("advanced");
    expect(mocks.countUserMessagesToday).toHaveBeenCalledWith("u2");
  });
});
