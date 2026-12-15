import { describe, expect, it } from "vitest";
import { buildNoWebAccessNote, detectResearchIntent } from "@/lib/chat/research-intent";
import { evaluatePolicyRuntime } from "@/lib/chat/policy-runtime";

describe("detectResearchIntent", () => {
  it.each([
    "Research the top 5 AI coding assistants in 2026 and compare them in a table.",
    "Look up the current price of the iPhone 17",
    "search the web for Next.js 16.5 release notes",
    "What are the latest AI news this week?",
    "Compare the best electric cars of 2026",
    "Which is better today, Vercel or Netlify pricing?",
    "Fais une recherche sur les meilleurs téléphones",
    "Compare les tarifs actuels de Stripe et Mollie",
    "Quels sont les meilleurs ordinateurs portables en 2026 ?",
  ])("asks for current facts: %s", (text) => {
    expect(detectResearchIntent(text)).toBe(true);
  });

  it.each([
    "Write a haiku about rain.",
    "Explain how React hooks work",
    "Compare these two functions and tell me which is faster",
    "Fix the bug in this code",
    "Résume ce texte en trois points",
    "",
  ])("does not: %s", (text) => {
    expect(detectResearchIntent(text)).toBe(false);
  });

  it("handles a missing message", () => {
    expect(detectResearchIntent(null)).toBe(false);
    expect(detectResearchIntent(undefined)).toBe(false);
  });
});

describe("buildNoWebAccessNote", () => {
  it("asks the model to flag possibly outdated facts and not to invent recent events", () => {
    const note = buildNoWebAccessNote({ signedIn: true });
    expect(note).toContain("may be out of date");
    expect(note).toContain("do not invent recent events");
    expect(note).not.toContain("signing in");
  });

  it("points a guest to sign-in and the Web search button", () => {
    expect(buildNoWebAccessNote({ signedIn: false })).toContain("signing in and turning on Web search");
  });
});

describe("evaluatePolicyRuntime with search turned on by Quill", () => {
  const base = { requestedCanvasBuildIntent: false, inferredCanvasBuildIntent: false };

  it("turns search on and marks it as automatic", async () => {
    const result = await evaluatePolicyRuntime({ ...base, webSearchRequested: false, autoWebSearch: true });
    expect(result.effectiveWebSearchRequested).toBe(true);
    expect(result.webSearchAuto).toBe(true);
    expect(result.policyWarnings).toEqual([]);
  });

  it("is not automatic when the user pressed the button", async () => {
    const result = await evaluatePolicyRuntime({ ...base, webSearchRequested: true, autoWebSearch: true });
    expect(result.effectiveWebSearchRequested).toBe(true);
    expect(result.webSearchAuto).toBe(false);
  });

  it("stays off when neither asked", async () => {
    const result = await evaluatePolicyRuntime({ ...base, webSearchRequested: false });
    expect(result.effectiveWebSearchRequested).toBe(false);
    expect(result.webSearchAuto).toBe(false);
  });
});
