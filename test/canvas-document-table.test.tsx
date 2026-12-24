import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CanvasPanel } from "@/components/agent/CanvasPanel";

const render = (markdown: string) => {
  const artifact = { type: "document", title: "Plan", payload: { markdown } };
  const content = `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact })}</quill-artifact>`;
  return renderToStaticMarkup(<CanvasPanel content={content} onClose={() => {}} />);
};

describe("Canvas document tables", () => {
  it("renders a Markdown table as a real, scrollable table", () => {
    const html = render("Intro\n\n| Plan | Price |\n|:---|---:|\n| **Free** | $0 |\n| Pro | $29 |\n\nAfter");
    expect(html).toContain("<table");
    expect(html).toContain("overflow-x-auto");
    expect(html.match(/<th /g)).toHaveLength(2);
    expect(html.match(/<td /g)).toHaveLength(4);
    expect(html).toMatch(/<td class="[^"]*text-right[^"]*">\$29<\/td>/);
    expect(html).toMatch(/<strong[^>]*>Free<\/strong>/);
    expect(html).not.toContain("|");
    expect(html).toContain(">After</p>");
  });

  it("leaves a table inside a code block, and a pipe in a sentence, as text", () => {
    const html = render("```\n| a | b |\n|---|---|\n```\n\nUse a | b to pipe.");
    expect(html).not.toContain("<table");
    expect(html).toContain("| a | b |");
    expect(html).toContain("Use a | b to pipe.");
  });
});
