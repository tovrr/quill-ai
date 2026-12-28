import { containsMarkdownTable, splitTableRow } from "@/lib/ai/markdown-table";

const FENCE = /^\s*(?:`{3,}|~{3,})/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_DIVIDER = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const BLOCK_MARK = /^\s*(?:#{1,6}\s+|>\s?)/;
const BULLET = /^\s*[-*+]\s+/;

function withoutInlineMarks(line: string): string {
  return line
    .replace(/!?\[([^[\]]*)\]\([^()\s]{1,2048}\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(?<![\w*])\*(?=\S)([^*\n]+)\*(?![\w*])/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1");
}

/** A Markdown text without its marks, for a short preview. Code keeps its own characters. */
export function plainTextOfMarkdown(text: string): string {
  const lines: string[] = [];
  let inCode = false;
  let inTable = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      lines.push(line);
      continue;
    }
    if (line.includes("|") && TABLE_DIVIDER.test(line.trim())) {
      // The line above was the header of the table.
      const header = lines.pop();
      if (header !== undefined) lines.push(splitTableRow(header).join(" · "));
      inTable = true;
      continue;
    }
    inTable = inTable && line.includes("|");
    if (RULE.test(line)) continue;
    const content = withoutInlineMarks(line.replace(BLOCK_MARK, "").replace(BULLET, "• "));
    lines.push(inTable ? splitTableRow(content).join(" · ") : content);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** True for a text whose list, table or code cannot be read on one line. */
export function losesLayout(text: string): boolean {
  const lines = text.split(/\r?\n/);
  return lines.some((line) => FENCE.test(line)) || lines.filter((line) => LIST_ITEM.test(line)).length > 1 || containsMarkdownTable(text);
}
