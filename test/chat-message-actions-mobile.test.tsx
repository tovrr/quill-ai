import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { CONTEXTUAL_ACTIONS_VISIBILITY_CLASS, RealMessageBubble } from "@/components/agent/RealMessageBubble";

const assistant: UIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "Here is the answer." }],
} as unknown as UIMessage;

const render = (contextualActions?: boolean) =>
  renderToStaticMarkup(createElement(RealMessageBubble, { message: assistant, contextualActions }));

const buttonClasses = (html: string, label: string) => {
  const match = html.match(new RegExp(`<button[^>]*class="([^"]*)"[^>]*>(?:(?!</button>).)*${label}`, "s"));
  return match?.[1].split(/\s+/) ?? [];
};

describe("response actions on touch screens (#149)", () => {
  it("are visible by default and only hidden until hover for a fine pointer", () => {
    const classes = CONTEXTUAL_ACTIONS_VISIBILITY_CLASS.split(" ");
    expect(classes).toContain("opacity-100");
    expect(classes).not.toContain("opacity-0");
    expect(classes).not.toContain("group-hover:opacity-100");
    expect(classes).toContain("pointer-fine:opacity-0");
    expect(classes).toContain("pointer-fine:group-hover:opacity-100");
    expect(classes).toContain("pointer-fine:group-focus-within:opacity-100");
  });

  it("renders the action row with the touch-safe visibility", () => {
    const html = render();
    expect(html).toContain(CONTEXTUAL_ACTIONS_VISIBILITY_CLASS);
    expect(html).not.toMatch(/class="[^"]*(?<![\w:-])opacity-0(?![\w-])/);
  });

  it("keeps the row always visible when contextual actions are off", () => {
    const html = render(false);
    expect(html).not.toContain("pointer-fine:opacity-0");
  });

  it.each(["Copy"])(
    "gives %s a 44px tap target on touch screens",
    (label) => {
      const classes = buttonClasses(render(), label);
      expect(classes).toContain("h-11");
      expect(classes).toContain("w-11");
      expect(classes).not.toContain("h-8");
      expect(classes).not.toContain("w-8");
      expect(classes).toContain("pointer-fine:h-8");
    },
  );

  it("has no button that does nothing", () => {
    expect([...render().matchAll(/<button/g)]).toHaveLength(1);
  });
});
