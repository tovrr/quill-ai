import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { SharedMessageBody } from "@/components/agent/SharedMessageBody";

const LONG = `https://example.com/${"path/".repeat(40)}`;
const LONG_LABEL = "a_long_label_".repeat(20);
const LINK = `[${LONG_LABEL}](${LONG})`;

const VOID_TAGS = new Set(["br", "hr", "img", "input", "path"]);
const WRAP_CLASSES = ["wrap-anywhere", "wrap-break-word", "wrap-normal", "break-words", "break-normal", "break-all"];

/** The classes of each element around the visible `text`, the closest one first. */
function ancestorsOf(html: string, text: string): string[][] {
  const stack: string[][] = [];
  for (const [token, closing, tag, attributes] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|[^<]+/gi)) {
    if (!tag) {
      if (token.includes(text)) return [...stack].reverse();
    } else if (closing) stack.pop();
    else if (!attributes.endsWith("/") && !VOID_TAGS.has(tag)) {
      stack.push(attributes.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? []);
    }
  }
  throw new Error(`"${text.slice(0, 30)}" is not in the visible text`);
}

/** The wrap class that applies to `text`: overflow-wrap is inherited, so the closest one wins. */
const wrapClassOf = (html: string, text: string) =>
  ancestorsOf(html, text)
    .flat()
    .find((name) => WRAP_CLASSES.includes(name));

const bubble = (role: "user" | "assistant", text: string) =>
  renderToStaticMarkup(
    createElement(RealMessageBubble, {
      message: { id: "m", role, parts: [{ type: "text", text }] } as unknown as UIMessage,
    }),
  );

describe("long links and code on a narrow screen", () => {
  it("breaks a long link in the user's own message and caps its width", () => {
    const html = bubble("user", `See ${LONG}`);
    expect(wrapClassOf(html, LONG)).toBe("wrap-anywhere");
    expect(ancestorsOf(html, LONG)[0]).toContain("max-w-full");
  });

  it.each([
    ["a paragraph", `**Read** ${LINK}`],
    ["a bullet", `- Open ${LINK}`],
    ["a numbered item", `1. Open ${LINK}`],
    ["a nested bullet", `- Parent\n  - Open ${LINK}`],
    ["a quote", `> ${LINK}`],
    ["a title", `## ${LINK}`],
    ["bold text", `**${LONG_LABEL}**`],
    ["inline code", `- Run \`${LONG_LABEL}\``],
  ])("breaks it in %s of an answer", (_place, text) => {
    expect(wrapClassOf(bubble("assistant", text), LONG_LABEL)).toBe("wrap-anywhere");
  });

  it.each([`- Open ${LONG}`, `1. Open ${LONG}`, `- ${LINK}`])("lets a list item shrink: %#", (text) => {
    const html = bubble("assistant", text);
    const around = ancestorsOf(html, text.includes(LONG_LABEL) ? LONG_LABEL : LONG);
    const row = around.findIndex((classes) => classes.includes("flex") && classes.includes("pl-2"));
    expect(row).toBeGreaterThan(0);
    expect(around[row - 1]).toContain("min-w-0");
  });

  it("breaks it on the public page of a shared chat", () => {
    const message = { kind: "text", role: "assistant", text: `- ${LINK}` } as const;
    const html = renderToStaticMarkup(createElement(SharedMessageBody, { message }));
    expect(wrapClassOf(html, LONG_LABEL)).toBe("wrap-anywhere");
  });

  it("keeps whole words in table cells, links included, which scroll sideways", () => {
    const html = bubble("assistant", `| Assistant | Link |\n|---|---|\n| Windsurf | ${LINK} |`);
    for (const text of ["Windsurf", LONG_LABEL]) {
      expect(wrapClassOf(html, text)).toBe("wrap-normal");
      expect(ancestorsOf(html, text).flat()).toContain("overflow-x-auto");
    }
  });
});
