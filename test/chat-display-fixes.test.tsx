import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import { RealMessageBubble, answerToCopy } from "@/components/agent/RealMessageBubble";
import { ClampedText, withLinkedImages } from "@/components/ui/clamped-text";
import { losesLayout, plainTextOfMarkdown } from "@/lib/ai/markdown-plain";
import { announceSavedChat, onSavedChat, withSavedChat } from "@/lib/chat/saved-chat-event";

const render = (text: string) =>
  renderToStaticMarkup(
    createElement(RealMessageBubble, {
      message: { id: "a1", role: "assistant", parts: [{ type: "text", text }] } as unknown as UIMessage,
    }),
  );
const indents = (html: string) => [...html.matchAll(/class="flex gap-2 pl-(\d+)"/g)].map((match) => Number(match[1]));
const envelope = (artifact: object) =>
  `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact })}</quill-artifact>`;

describe("lists in an answer", () => {
  it("formats nested items, without a stray star", () => {
    const html = render("*   **Day 1**\n    *   **Content:** a post\n    *   **Goal:** views\n*   **Day 2**");
    expect(html).toContain("Content:</strong> a post");
    expect(html).not.toContain("*");
    expect(indents(html)).toEqual([2, 7, 7, 2]);
  });

  it("nests bullets under a numbered item, also after an empty line", () => {
    const html = render("1. First\n\n   - detail\n2. Second");
    expect(indents(html)).toEqual([2, 7, 2]);
    expect(html).toContain("1.</span>");
    expect(html).toContain("2.</span>");
  });

  it("starts again at the first level after a paragraph", () => {
    expect(indents(render("- a\n  - b\nText\n  - c"))).toEqual([2, 7, 2]);
  });

  it("leaves a line that starts with bold or a negative number alone", () => {
    expect(indents(render("**Bold** start\n-5 degrees\n3.5 km"))).toEqual([]);
  });
});

describe("what must stay as it was", () => {
  it("keeps the mark of a numbered line and a sum", () => {
    expect(render("**a**\n3) third")).toContain("3)</span>");
    expect(render("**a**\n10\n+ 5")).toContain("+ 5");
  });

  it("shows code indented in a list as code, not as items", () => {
    const html = render("1. Run\n\n   ```yaml\n   - name: x\n     run: y\n   ```\n2. Done");
    expect(html).toContain("<code>- name: x\n  run: y</code>");
    expect(indents(html)).toEqual([2, 2]);
  });
});

describe("copying an answer", () => {
  it("gives the page, the document or the files, not the envelope", () => {
    const html = "<!DOCTYPE html><html><body>Hi</body></html>";
    expect(answerToCopy(envelope({ type: "page", title: "P", payload: { html } }))).toBe(html);
    expect(answerToCopy(envelope({ type: "document", title: "D", payload: { markdown: "# Plan" } }))).toBe("# Plan");
    const files = answerToCopy(
      envelope({ type: "react-app", title: "A", payload: { entry: "/App.tsx", files: { "/App.tsx": "export default 1" } } }),
    );
    expect(files).toContain("export default 1");
    expect(files).not.toContain("quill-artifact");
  });

  it("keeps an ordinary answer as it is", () => {
    const text = "**Yes**\n\n```html\n<p>Hi</p>\n```";
    expect(answerToCopy(text)).toBe(text);
  });
});

describe("the result of an Autopilot run", () => {
  const RESULT = "## Plan\n\nHere is **bold**, a [link](https://example.com):\n- one\n- `two`\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst a = '**x**';\n```";

  it("is previewed without Markdown marks, code untouched", () => {
    expect(plainTextOfMarkdown(RESULT)).toBe(
      "Plan\n\nHere is bold, a link:\n• one\n• two\n\nA · B\n1 · 2\n\nconst a = '**x**';",
    );
    expect(plainTextOfMarkdown("5 * 3 * 2 = 30, a_b_c")).toBe("5 * 3 * 2 = 30, a_b_c");
  });

  it("links an image instead of loading it", () => {
    expect(withLinkedImages("![a chart](https://example.com/a.png) and wow! [x](https://example.com)")).toBe(
      "[a chart](https://example.com/a.png) and wow! [x](https://example.com)",
    );
  });

  it("can be opened when its layout is lost, even if it fits", () => {
    expect(losesLayout(RESULT)).toBe(true);
    expect(losesLayout("Two **words**")).toBe(false);
    expect(renderToStaticMarkup(<ClampedText markdown text={RESULT} />)).toContain("Show all");
    expect(renderToStaticMarkup(<ClampedText markdown text="Two **words**" />)).not.toContain("Show all");
    expect(renderToStaticMarkup(<ClampedText text="Two **words**" />)).toContain("Two **words**");
  });
});

describe("a new chat in the sidebar", () => {
  it("comes first, and a renamed one keeps its place", () => {
    const chats = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
    expect(withSavedChat(chats, { id: "c", title: "C" }).map((chat) => chat.id)).toEqual(["c", "a", "b"]);
    expect(withSavedChat(chats, { id: "b", title: "New" })).toEqual([chats[0], { id: "b", title: "New" }]);
  });

  it("is announced to the list until it stops listening", () => {
    vi.stubGlobal("window", new EventTarget());
    const show = vi.fn();
    const stop = onSavedChat(show);
    announceSavedChat({ id: "a", title: "A" });
    stop();
    announceSavedChat({ id: "b", title: "B" });
    expect(show.mock.calls).toEqual([[{ id: "a", title: "A" }]]);
    vi.unstubAllGlobals();
  });
});
