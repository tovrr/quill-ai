import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownText, RealMessageBubble, answerToCopy } from "@/components/agent/RealMessageBubble";
import { ClampedText } from "@/components/ui/clamped-text";
import { losesLayout, plainTextOfMarkdown } from "@/lib/ai/markdown-plain";
import { announceSavedChat, onSavedChat, showSavedChatOnce, withSavedChat } from "@/lib/chat/saved-chat-event";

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

  it("shows the boxes of a task list, also with escaped brackets", () => {
    const html = render("- [ ] Open the **till**\n- [x] Lights\n- \\[ ] Door\n- [link](https://example.com)\n1. [ ] Numbered");
    expect(html.match(/☐/g)).toHaveLength(2);
    expect(html).toContain("☑");
    expect(html).toContain("till</strong>");
    expect(html).toContain("[ ] Numbered");
    expect(plainTextOfMarkdown("- [ ] Till\n- [X] Lights\n- Door")).toBe("☐ Till\n☑ Lights\n• Door");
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

  it("keeps the text around the creation", () => {
    const creation = { type: "document", title: "D", payload: { markdown: "# Plan" } };
    const json = JSON.stringify({ artifactVersion: 1, artifact: creation });
    const expected = "Here is {your} plan:\n\n# Plan\n\nAnything else?";
    for (const block of [envelope(creation), `\`\`\`json\n${json}\n\`\`\``, json]) {
      expect(answerToCopy(`Here is {your} plan:\n${block}\nAnything else?`)).toBe(expected);
    }
  });

  it("ends the creation where its JSON closes", () => {
    const markdown = "# Plan\n\n```js\nconst a = { b: 1 };\n```\n\nThe end }";
    const json = JSON.stringify({ artifactVersion: 1, artifact: { type: "document", title: "D", payload: { markdown } } });
    const after = "Use {name} here, or:\n\n```js\nrun({});\n```";
    const blocks = [json, `${json}}`, `<quill-artifact>${json}</quill-artifact>`];
    const fenced = blocks.flatMap((block) => [`\`\`\`json\n${block}\n\`\`\``, `\`\`\`\n${block}\n\`\`\``]);
    for (const block of [...blocks, ...fenced]) {
      expect(answerToCopy(`Before {this}:\n${block}\n${after}`)).toBe(`Before {this}:\n\n${markdown}\n\n${after}`);
      expect(answerToCopy(block)).toBe(markdown);
    }
  });

  it("gives the whole answer when the end of the creation is not sure", () => {
    const json = JSON.stringify({ artifactVersion: 1, artifact: { type: "document", title: "D", payload: { markdown: "# Plan" } } });
    for (const text of [
      `\`\`\`json\n${json.slice(0, -1)}\n\`\`\`\nUse {name} here}`,
      `<quill-artifact>${json}\nA note</quill-artifact>`,
      `<quill-artifact>${json}\nA note`,
      `Before\n${json.slice(0, -9)}`,
    ]) {
      expect(answerToCopy(text)).toBe(text);
    }
  });

  it("leaves the code blocks beside a creation whole", () => {
    const block = envelope({ type: "document", title: "D", payload: { markdown: "# Plan" } });
    const code = "```js\na();\n```";
    expect(answerToCopy(`${code}\n${block}\n${code}`)).toBe(`${code}\n\n# Plan\n\n${code}`);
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

  it.each([
    ["![a chart](https://example.com/a.png)", ">a chart</a>"],
    ["![](https://example.com/a.png)", ">https://example.com/a.png</a>"],
    ["!![a](https://example.com/a.png)", ">a</a>"],
    ['![a](https://example.com/a.png "Title")', 'href="https://example.com/a.png"'],
    ["![a [b](https://example.com/a.png)", 'href="https://example.com/a.png"'],
    ["| A |\n|---|\n| ![a](https://example.com/a.png) |", ">a</a>"],
  ])("shows a link for the image %s", (text, link) => {
    const html = renderToStaticMarkup(<MarkdownText text={text} images="link" />);
    expect(html).toContain(link);
    expect(html).not.toContain("<img");
  });

  it("opens with links for its images", () => {
    expect(readFileSync("src/components/ui/clamped-text.tsx", "utf8")).toContain('<MarkdownText text={text} images="link" />');
  });

  it.each(["![", "![a", "![a](", "[", "**a", "*a ", "`a", "|", " "])("shows a long text of %j quickly", (piece) => {
    const text = `${piece.repeat(Math.ceil(100_000 / piece.length))}x|`;
    const start = performance.now();
    plainTextOfMarkdown(text);
    losesLayout(text);
    renderToStaticMarkup(<MarkdownText text={text} images="link" />);
    expect(performance.now() - start).toBeLessThan(2_000);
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

  describe("once the server has saved it", () => {
    const announced = vi.fn();
    let title = "New chat";
    const screen = { isAuthenticated: true, updateTitle: (update: (shown: string) => string) => void (title = update(title)) };
    const answerWith = (saved: string) =>
      vi.fn(async () => Response.json({ chat: { title: saved }, messages: [{ id: "m1" }] }));

    beforeEach(() => {
      title = "New chat";
      announced.mockClear();
      vi.stubGlobal("window", new EventTarget());
      onSavedChat(announced);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("is read once, then shown in the header and the list", async () => {
      const fetchMock = answerWith("Coffee club");
      vi.stubGlobal("fetch", fetchMock);
      const isListed = { current: false };
      await Promise.all([showSavedChatOnce("a", isListed, screen), showSavedChatOnce("a", isListed, screen)]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(title).toBe("Coffee club");
      expect(announced.mock.calls).toEqual([[{ id: "a", title: "Coffee club" }]]);
    });

    it("is not read for a guest, nor when the list already has it", async () => {
      const fetchMock = answerWith("Coffee club");
      vi.stubGlobal("fetch", fetchMock);
      await showSavedChatOnce("a", { current: false }, { ...screen, isAuthenticated: false });
      await showSavedChatOnce("a", { current: true }, screen);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("is read again at the next answer when the read failed", async () => {
      const isListed = { current: false };
      vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
      await showSavedChatOnce("a", isListed, screen);
      expect(announced).not.toHaveBeenCalled();
      vi.stubGlobal("fetch", answerWith("Coffee club"));
      await showSavedChatOnce("a", isListed, screen);
      expect(title).toBe("Coffee club");
    });

    it("keeps a title the person typed", async () => {
      title = "Mine";
      vi.stubGlobal("fetch", answerWith("Coffee club"));
      await showSavedChatOnce("a", { current: false }, screen);
      expect(title).toBe("Mine");
    });

    it("keeps a name saved during the read", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => {
        announceSavedChat({ id: "a", title: "Mine" });
        return Response.json({ chat: { title: "Coffee club" }, messages: [{ id: "m1" }] });
      }));
      await showSavedChatOnce("a", { current: false }, screen);
      expect(announced.mock.calls).toEqual([[{ id: "a", title: "Mine" }]]);
    });

    it("is looked for when an answer starts and after a generated image", () => {
      const page = readFileSync("src/app/agent/page.tsx", "utf8");
      expect(page).toContain('if (status === "streaming") void showSavedChat();');
      expect(page).toMatch(/if \(data\.warning\) setPageError\(data\.warning\);\s+void showSavedChat\(\);/);
    });
  });
});
