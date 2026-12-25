import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("headline of the public pages", () => {
  it.each([
    ["src/components/site/HomeView.tsx", "See what your AI agents do."],
    ["src/components/site/AboutView.tsx", "Your secure control center for AI agents"],
  ])("%s shows the current positioning", (file, expected) => {
    const headline = readFileSync(file, "utf8")
      .match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\{t\("([^"]*)"\)\}/, "$1")
      .replace(/\s+/g, " ")
      .trim();
    expect(headline).toBe(expected);
  });
});
