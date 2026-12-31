import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { CanvasPanel } from "@/components/agent/CanvasPanel";
import { isReadyForCanvas } from "@/components/agent/canvas-utils";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { buildLoopGuardMessage } from "@/lib/agent/loop-guards";
import { CHAT_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { SharedMessageBody } from "@/components/agent/SharedMessageBody";
import { FR } from "@/lib/i18n/fr";
import { systemText } from "@/lib/i18n/system-texts";
import { creationToStart, isCreationUnfinished, isPageUnfinished, splitPage, unfinishedTitle } from "@/lib/builder/creation-stream";

const page = "<!DOCTYPE html><html><head><title>Café</title></head><body><h1>Café</h1></body></html>";
const envelope = (artifact: object) => `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact })}\n</quill-artifact>`;
const cases: Record<string, string> = {
  page: envelope({ type: "page", title: "Café", payload: { html: page } }),
  react: envelope({ type: "react-app", title: "Café", payload: { files: { "src/App.jsx": "export default function App() { return <h1>Hi</h1> }" } } }),
  tagged: [
    "<quill-artifact>",
    JSON.stringify({ artifactVersion: 1, artifact: { type: "nextjs-bundle", title: "Café", payload: {} } }),
    '<quill-file path="package.json">',
    '{ "name": "cafe" }',
    "</quill-file>",
    '<quill-file path="app/page.tsx">',
    "export default function Page() { return <main>Café</main> }",
    "</quill-file>",
    "</quill-artifact>",
  ].join("\n"),
  fenced: `\`\`\`json\n${envelope({ type: "page", title: "Café", payload: { html: page } })}\n\`\`\``,
};

/** The states of an answer at each letter, without the repeats. */
function states(text: string): boolean[] {
  const all = Array.from({ length: text.length }, (_, index) => isCreationUnfinished(text.slice(0, index + 1)));
  return all.filter((state, index) => index === 0 || state !== all[index - 1]);
}

describe("creationToStart", () => {
  it.each(Object.entries(cases))("waits for the last letter of the creation: %s", (_, text) => {
    const cut = text.lastIndexOf("</quill-artifact>") + "</quill-artifact>".length - 1;
    // Shorter, it is a text without a project: nothing to start.
    for (let end = text.indexOf("<quill-artifact>") + "<quill".length; end <= cut; end++) expect(creationToStart(text.slice(0, end), true)).toBeNull();
    expect(creationToStart(text, true)).toBe(text);
    expect(creationToStart(text, false)).toBeNull();
  });
});

describe("isCreationUnfinished", () => {
  it.each(Object.entries(cases))("changes once to unfinished and once to whole: %s", (_, text) => {
    expect(states(`Here it is:\n\n${text}\n\nTell me.`)).toEqual([false, true, false]);
  });

  it("ends when an envelope without its tag is whole", () => {
    const text = JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "Café", payload: { html: page } } });
    expect(isCreationUnfinished(text.slice(0, -5))).toBe(true);
    expect(isCreationUnfinished(text)).toBe(false);
  });

  it.each([
    "```js\nconsole.log('hello');\n",
    "```html\n<!DOCTYPE html><html><body>",
    '```json\n{ "name": "cafe", "version": "1.0.0" }',
    "The `<quill-artifact>` tag holds a creation.",
    "Compare a < b and <query> in the text",
  ])("leaves the code of an ordinary answer: %s", (text) => {
    expect(states(text)).toEqual([false]);
  });
});

describe("what the Canvas takes from an answer being written", () => {
  const untagged = JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "Café", payload: { html: page } } });
  const answers = { ...cases, untagged, "page in a code block": `\`\`\`html\n${page}\n\`\`\``, "page alone": page };

  it.each(Object.entries(answers))("takes it once, when it is whole: %s", (_, text) => {
    const whole = `${text}\n\nTell me.`;
    const taken = Array.from({ length: whole.length }, (_, index) => isReadyForCanvas(whole.slice(0, index + 1), true));
    const first = taken.indexOf(true);
    expect(taken.slice(first)).not.toContain(false);
    // At the end of the creation: not at its first file, nor at the start of its page.
    expect(first).toBeGreaterThan(text.length - 15);
  });

  it("is what the chat page asks before each change of the Canvas", () => {
    const source = readFileSync("src/app/agent/page.tsx", "utf8");
    expect(source).toMatch(/if \(isReadyForCanvas\(text, isLoading\)\) \{[^}]*setCanvasContent\(text\);/);
    expect(source.match(/setCanvasContent\(text\)/g)).toHaveLength(1);
  });
});

describe("isPageUnfinished", () => {
  it("waits for the end of the page", () => {
    expect(isPageUnfinished(`\`\`\`html\n${page.slice(0, -4)}`)).toBe(true);
    expect(isPageUnfinished(`\`\`\`html\n${page}`)).toBe(false);
    expect(isPageUnfinished("Hello")).toBe(false);
  });
});

describe("unfinishedTitle", () => {
  it("gives the title once it is whole, and never one of the code", () => {
    expect(unfinishedTitle('<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","title":"Caf')).toBeNull();
    expect(unfinishedTitle('<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","title":"Café","pay')).toBe("Café");
    expect(unfinishedTitle('<quill-artifact>{"artifactVersion":1,"payload":{"files":{"a.json":"x"},"title":"No"')).toBeNull();
  });
});

const bubble = (text: string, isStreaming: boolean, messages: typeof FR | null = null) =>
  renderToStaticMarkup(
    <LocaleProvider messages={messages}>
      <RealMessageBubble message={{ id: "a1", role: "assistant", parts: [{ type: "text", text }] } as unknown as UIMessage} isStreaming={isStreaming} />
    </LocaleProvider>,
  );
/** The text on screen, outside the boxes of code. */
const outsideCode = (html: string) => html.replace(/<pre[\s\S]*?<\/pre>/g, "").replace(/<[^>]+>/g, "\n");

describe("the chat while a creation is written", () => {
  it("shows its title and none of its code, then its card", () => {
    const half = bubble(cases.react.slice(0, -40), true);
    expect(half).toContain("Café");
    expect(half).toContain("Building...");
    expect(half).not.toContain("export default");
    expect(bubble(cases.react, true)).toContain("React app");
  });

  it("says that a creation cut before its end cannot be read", () => {
    const long = envelope({ type: "page", title: "Café", payload: { html: `<html>${"<p>text</p>".repeat(80)}</html>` } });
    expect(bubble(long.slice(0, 700), false)).toContain("could not be parsed");
  });

  it("keeps the code of a page in a box, and other code in full", () => {
    for (const isStreaming of [true, false]) {
      const html = bubble(`Here it is:\n\n\`\`\`html\n${page}\n\`\`\``, isStreaming);
      expect(html).toContain("&lt;!DOCTYPE html&gt;");
      expect(html).toContain("max-h-80");
      expect(bubble(page, isStreaming)).toContain("max-h-80");
      expect(bubble("```js\nlet a = 1;\n```", isStreaming)).not.toContain("max-h-80");
    }
  });
});

describe("the words after a page written without a code block", () => {
  it("are text, outside the box", () => {
    const html = bubble(`${page}\n\nChange the **title** if you like.`, false);
    expect(html).toContain("title</strong>");
    expect(html.indexOf("</pre>")).toBeLessThan(html.indexOf("if you like"));
  });
});

describe("the notices at the end of an answer with a page", () => {
  const cut = page.slice(0, -20);
  const answers = {
    "whole page": page,
    "page, then words": `${page}\n\nChange the title if you like.`,
    "cut page": cut,
    "page in a code block": `Here:\n\n\`\`\`html\n${page}\n\`\`\``,
    "cut page in a code block": `Here:\n\n\`\`\`html\n${cut}`,
  };
  const notices = [buildLoopGuardMessage("tool_failures"), CHAT_INCOMPLETE_TEXT["step-limit"]];

  it.each(Object.entries(answers))("are read in both languages, outside the code: %s", (_, text) => {
    const saved = [text, ...notices].join("\n\n");
    for (const messages of [null, FR]) {
      const shown = outsideCode(bubble(saved, false, messages));
      for (const notice of notices) expect(shown).toContain(systemText(messages, notice));
      if (messages) expect(shown).not.toMatch(/I stopped here|This answer is incomplete/);
      if (text.includes("Change the title")) expect(shown).toContain("Change the title if you like.");
      if (text.startsWith("Here")) expect(shown).toContain("Here:");
    }
  });

  it("stay as they were for an answer without a page", () => {
    const html = bubble(["Settings\n\nDone", ...notices].join("\n\n"), false, FR);
    expect(html).toContain(`Settings\n\nDone\n\n${systemText(FR, notices[0])}`);
  });

  it("the shared page keeps the whole code, without a box", () => {
    const text = answers["page in a code block"];
    expect(renderToStaticMarkup(<SharedMessageBody message={{ role: "assistant", kind: "text", text }} />)).not.toContain("max-h-80");
  });
});

describe("splitPage", () => {
  it("ends at the closing tag of the page, not at one named in a script or in the words after it", () => {
    const script = page.replace("<h1>", '<script>const end = "</html>";</script><h1>');
    expect(splitPage(`${script}\n\nThe </html> tag ends it.`)).toEqual([script, "The </html> tag ends it."]);
    expect(splitPage(`${page} Tell me.`)).toEqual([page, "Tell me."]);
    expect(splitPage("<html><body>")).toEqual(["<html><body>", ""]);
  });
});

describe("the Canvas while Nirlo works", () => {
  it.each([true, false])("keeps the preview, working: %s", (isWorking) => {
    const html = renderToStaticMarkup(createElement(CanvasPanel, { content: cases.page, onClose: () => {}, isWorking }));
    expect(html).toContain("<iframe");
    expect(html).not.toContain("<pre");
  });
});
