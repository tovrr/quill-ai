import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("headline of the public pages", () => {
  it.each(["src/app/page.tsx", "src/app/about/page.tsx"])("%s shows the current positioning", (file) => {
    const headline = readFileSync(file, "utf8")
      .match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    expect(headline).toBe("Your secure control center for AI agents");
  });
});
