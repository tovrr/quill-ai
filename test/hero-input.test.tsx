import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HeroInput, PLACEHOLDERS, suggestionToAccept } from "@/components/HeroInput";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe("suggestionToAccept", () => {
  it("returns the whole example on screen, whichever it is", () => {
    PLACEHOLDERS.forEach((text, placeholderIndex) => {
      expect(suggestionToAccept({ value: "", placeholderIndex, reducedMotion: false })).toBe(text);
    });
  });

  it("returns the first example under reduced motion, the only one shown then", () => {
    expect(suggestionToAccept({ value: "", placeholderIndex: 3, reducedMotion: true })).toBe(PLACEHOLDERS[0]);
  });

  it("never replaces text the user typed, but ignores blank space", () => {
    expect(suggestionToAccept({ value: "my task", placeholderIndex: 1, reducedMotion: false })).toBeNull();
    expect(suggestionToAccept({ value: "  \n", placeholderIndex: 1, reducedMotion: false })).toBe(PLACEHOLDERS[1]);
  });
});

describe("home page keyboard hints", () => {
  const html = renderToStaticMarkup(<HeroInput />);
  // What is left on a touch device, where the CSS hides .keyboard-hint.
  const onTouch = html.replace(/<(kbd|span) class="keyboard-hint[^>]*>.*?<\/\1>/g, "");

  it("names the Tab key on desktop", () => {
    expect(html).toContain(">Tab</kbd>");
    expect(html).toContain("Press Tab to accept suggestion, Enter to send. ");
  });

  it("leaves only Accept and the sign-in line on touch devices", () => {
    const text = onTouch.replace(/<[^>]*>/g, " ");
    expect(text).not.toMatch(/\bTab\b|\bEnter\b/);
    expect(text).toContain("Accept");
    expect(text).toContain("No account needed. Web search needs a free account.");
  });

  it("relies on a CSS rule that hides the hints on touch devices", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.keyboard-hint \{\s*display: none;/);
  });
});
