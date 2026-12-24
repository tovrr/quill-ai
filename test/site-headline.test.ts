import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("headline of the public pages", () => {
  it.each(["src/components/site/HomeView.tsx", "src/components/site/AboutView.tsx"])("%s shows the current positioning", (file) => {
    const headline = readFileSync(file, "utf8")
      .match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\{t\("([^"]*)"\)\}/, "$1")
      .replace(/\s+/g, " ")
      .trim();
    expect(headline).toBe("Your secure control center for AI agents");
  });
});
