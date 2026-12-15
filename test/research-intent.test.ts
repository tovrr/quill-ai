import { describe, expect, it } from "vitest";
import { buildNoWebAccessNote, detectResearchIntent } from "@/lib/chat/research-intent";
import { evaluatePolicyRuntime } from "@/lib/chat/policy-runtime";

describe("detectResearchIntent", () => {
  it.each([
    "Research the top 5 AI coding assistants in 2026 and compare them in a table.",
    "What is the price of the iPhone 17?",
    "Look it up online: who maintains Vite now?",
    "search the web for Next.js 16.5 release notes",
    "What are the latest AI news this week?",
    "Compare the best electric cars of 2026",
    "Which is better today, Vercel or Netlify pricing?",
    "Fais une recherche sur les meilleurs téléphones",
    "Cherche sur internet la dernière version de Node",
    "Compare les meilleurs hébergeurs web en 2026",
    "How much does a Vercel Pro plan cost?",
    "Quels sont les tarifs de Netlify ?",
    "Give me the news about Next.js",
    "Quels sont les meilleurs ordinateurs portables en 2026 ?",
    // Product names that look like identifiers still count as real-world things.
    "Compare the best iPhone and macOS laptops in 2026",
    // Fourth review: plain tech words in a real-world comparison are still research.
    "Compare the best React component libraries in 2026",
    "Which are the best React state hooks libraries today?",
    "Compare the top 5 database schema migration tools in 2026",
    "Best GraphQL query clients in 2026 compared",
  ])("asks for current facts: %s", (text) => {
    expect(detectResearchIntent(text)).toBe(true);
  });

  it.each([
    "Write a haiku about rain.",
    // Everyday coding prompts: each match would use one of the user's daily searches.
    "Write a function to search for duplicates",
    "Implement a look up table in C",
    "How do I call the Google Maps API from React?",
    "Implémente une recherche binaire",
    "Summarize this research paper",
    "Compare the current implementation with the best approach",
    "Add a search bar that looks up users",
    "What is the time complexity of quicksort?",
    // Second review: still coding, still no search.
    "What's the best way to store prices in Postgres?",
    "Compare two prices in JavaScript",
    "Write the best 2048 game clone in React",
    "Which is the best data structure as of ES2022?",
    "Fix the bug in my news feed component",
    "Add a pricing for each plan in the table",
    "Explain how React hooks work",
    "Compare these two functions and tell me which is faster",
    "Fix the bug in this code",
    "Résume ce texte en trois points",
    // Third review: a current word or a year next to code is still about code.
    "Compare the latest commit with the previous one",
    "Which is better today: useMemo or useCallback for this list?",
    "Research the codebase for usages of fetchUser",
    "Compare 2024-01-01 and 2025-02-02 in JS",
    "Compare the latest version of `parseDate` with the old one",
    "Which is better today: this component or the old one?",
    "Compare my query with the latest one in SQL",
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

  it.each(["productivity", "coder"])(
    "keeps search off, without a warning, for an agent (%s) whose policy requires an explicit checkpoint",
    async (killerId) => {
      const result = await evaluatePolicyRuntime({ ...base, killerId, webSearchRequested: false, autoWebSearch: true });
      expect(result.effectiveWebSearchRequested).toBe(false);
      expect(result.webSearchAuto).toBe(false);
      expect(result.policyWarnings.join(" ")).not.toMatch(/web search|external network/i);
    },
  );

  it("stays off when neither asked", async () => {
    const result = await evaluatePolicyRuntime({ ...base, webSearchRequested: false });
    expect(result.effectiveWebSearchRequested).toBe(false);
    expect(result.webSearchAuto).toBe(false);
  });
});
