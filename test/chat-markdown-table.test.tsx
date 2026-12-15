import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { containsMarkdownTable, parseMarkdownTable, splitTableRow } from "@/lib/ai/markdown-table";

const TABLE = [
  "| Assistant | Maker | Price |",
  "|:---|:---:|---:|",
  "| Copilot | GitHub | $10 |",
  "| Cursor | Anysphere | $20 |",
  "| Windsurf | Codeium | $15 |",
].join("\n");

const assistant = (text: string): UIMessage =>
  ({ id: "a1", role: "assistant", parts: [{ type: "text", text }] }) as unknown as UIMessage;

const render = (text: string) => renderToStaticMarkup(createElement(RealMessageBubble, { message: assistant(text) }));

describe("parseMarkdownTable", () => {
  it("reads the header, the alignment and the rows", () => {
    const table = parseMarkdownTable(TABLE.split("\n"), 0);
    expect(table).toEqual({
      header: ["Assistant", "Maker", "Price"],
      align: ["left", "center", "right"],
      rows: [
        ["Copilot", "GitHub", "$10"],
        ["Cursor", "Anysphere", "$20"],
        ["Windsurf", "Codeium", "$15"],
      ],
      end: 5,
    });
  });

  it("accepts rows without outer pipes and pads short rows", () => {
    const table = parseMarkdownTable(["a | b", "--- | ---", "1 |", "Next paragraph"], 0);
    expect(table?.rows).toEqual([["1", ""]]);
    expect(table?.end).toBe(3);
  });

  it("keeps an escaped pipe inside a cell", () => {
    expect(splitTableRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
  });

  it("is not fooled by a pipe in prose or a horizontal rule", () => {
    expect(parseMarkdownTable(["Use a | b to pipe.", "Next line"], 0)).toBeNull();
    expect(parseMarkdownTable(["a | b", "---"], 0)).toBeNull();
    expect(containsMarkdownTable("Run `ls | grep x` and stop.")).toBe(false);
  });
});

describe("RealMessageBubble tables", () => {
  it("renders a 3×3 table as a real, scrollable <table>", () => {
    const html = render(`Here is the comparison:\n\n${TABLE}\n\nSources below.`);
    expect(html).toContain("<table");
    expect(html).toContain("overflow-x-auto");
    expect(html.match(/<th /g)).toHaveLength(3);
    expect(html.match(/<tr /g)).toHaveLength(3);
    expect(html.match(/<td /g)).toHaveLength(9);
    expect(html).toContain("text-right");
    expect(html).not.toContain("| Copilot |");
  });

  it("renders a reply that is only a table", () => {
    const html = render(TABLE);
    expect(html).toContain("<table");
    expect(html).not.toContain("whitespace-pre-wrap");
  });

  it("renders inline Markdown inside cells", () => {
    const html = render("| Tool | Note |\n|---|---|\n| **Cursor** | `fast` |");
    expect(html).toContain("<strong");
    expect(html).toContain("<code");
  });
});

describe("RealMessageBubble links", () => {
  it("turns citations into links that open in a new tab", () => {
    const html = render("Cursor raised money [1](https://example.com/news).");
    expect(html).toContain('href="https://example.com/news"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it("never makes a non-web link clickable", () => {
    const html = render("Click [here](javascript:alert(1)) now.");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<a ");
  });
});
