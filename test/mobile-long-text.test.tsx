import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { SharedMessageBody } from "@/components/agent/SharedMessageBody";

const LONG = `https://example.com/${"path/".repeat(40)}`;

/** The classes of the closest element that holds `text` and carries `className`. */
const wraps = (html: string, className: string, text: string) => {
  const start = html.search(new RegExp(`class="[^"]*(?<![\\w-])${className}(?![\\w-])`));
  return start >= 0 && html.indexOf(text) > start;
};

const bubble = (role: "user" | "assistant", text: string) =>
  renderToStaticMarkup(
    createElement(RealMessageBubble, {
      message: { id: "m", role, parts: [{ type: "text", text }] } as unknown as UIMessage,
    }),
  );

describe("long links and code on a narrow screen", () => {
  it("breaks a long link in the user's own message and caps its width", () => {
    const html = bubble("user", `See ${LONG}`);
    expect(wraps(html, "wrap-anywhere", LONG)).toBe(true);
    expect(wraps(html, "max-w-full", LONG)).toBe(true);
  });

  it("breaks a long link and inline code in a formatted answer", () => {
    const html = bubble("assistant", `1. Open ${LONG}\n2. Run \`${"a_long_name_".repeat(10)}\``);
    expect(wraps(html, "wrap-anywhere", LONG)).toBe(true);
    expect(wraps(html, "wrap-anywhere", "a_long_name_")).toBe(true);
  });

  it("breaks them on the public page of a shared chat", () => {
    const html = renderToStaticMarkup(
      createElement(SharedMessageBody, { message: { kind: "text", role: "assistant", text: `**Link** ${LONG}` } as never }),
    );
    expect(wraps(html, "wrap-anywhere", LONG)).toBe(true);
  });

  it("keeps whole words in table cells, which scroll sideways", () => {
    const html = bubble("assistant", "| Assistant | Price |\n|---|---|\n| Windsurf | $15 |");
    expect(html).toMatch(/class="wrap-normal [^"]*overflow-x-auto[^"]*"[^>]*><table/);
  });
});
