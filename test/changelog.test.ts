import { describe, expect, it } from "vitest";
import { CHANGELOG } from "@/lib/changelog";
import { findGuide } from "@/lib/docs/guides";

describe("the changelog", () => {
  it("lists real days once, newest first, each with something to read", () => {
    const dates = CHANGELOG.map(({ date }) => date);
    for (const date of dates) expect(new Date(date).toISOString().slice(0, 10)).toBe(date);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
    for (const { entries } of CHANGELOG) expect(entries.length).toBeGreaterThan(0);
  });

  it("links only to guides that exist, and marks the pages that stay out of the Android app", () => {
    for (const { link, websiteOnly } of CHANGELOG.flatMap(({ entries }) => entries)) {
      if (!link) continue;
      if ("guide" in link) expect(findGuide(link.guide)).toBeDefined();
      else if (link.page === "/download" || link.page === "/pricing") expect(websiteOnly).toBe(true);
    }
  });
});
