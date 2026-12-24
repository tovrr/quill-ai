// GitHub-flavoured Markdown tables for our own Markdown parsers: the chat bubble
// (RealMessageBubble.tsx) and the Canvas document (CanvasDocument.tsx). Kept here, without React, so the rules are easy to test.

export type TableAlign = "left" | "center" | "right" | null;

export type MarkdownTable = {
  header: string[];
  align: TableAlign[];
  rows: string[][];
  // Index of the first line after the table.
  end: number;
};

const MAX_COLUMNS = 20;

// Splits a row on pipes that are not escaped (\|), dropping the optional outer pipes.
export function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === "\\" && row[i + 1] === "|") {
      current += "|";
      i++;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

const DIVIDER_CELL = /^:?-{1,}:?$/;

function parseDivider(line: string): TableAlign[] | null {
  if (!line.includes("-")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0 || !cells.every((cell) => DIVIDER_CELL.test(cell))) return null;
  return cells.map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

function looksLikeRow(line: string | undefined): line is string {
  return typeof line === "string" && line.includes("|") && line.trim() !== "";
}

// Reads a table that starts at lines[start] (header row, then divider row), or returns null.
export function parseMarkdownTable(lines: string[], start: number): MarkdownTable | null {
  const headerLine = lines[start];
  if (!looksLikeRow(headerLine)) return null;
  const align = parseDivider(lines[start + 1] ?? "");
  if (!align) return null;

  const header = splitTableRow(headerLine);
  if (header.length < 2 && !headerLine.trim().startsWith("|")) return null;
  if (header.length !== align.length || header.length > MAX_COLUMNS) return null;

  const rows: string[][] = [];
  let i = start + 2;
  while (looksLikeRow(lines[i])) {
    const cells = splitTableRow(lines[i]);
    // Pad or cut each row to the header's width, as GitHub does.
    rows.push(Array.from({ length: header.length }, (_, c) => cells[c] ?? ""));
    i++;
  }
  return { header, align, rows, end: i };
}

export function containsMarkdownTable(text: string): boolean {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    if (parseMarkdownTable(lines, i)) return true;
  }
  return false;
}

/** Plain text of one cell: inline markdown removed, no tab or line break left. */
function plainCell(cell: string): string {
  return cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/[\t\r\n]+/g, " ")
    .trim();
}

const NUMBER_LIKE = /^[+-]?(\d[\d\s.,]*)?\d([.,]\d+)?%?$/;

/**
 * One cell made safe to paste. Excel and Sheets read pasted tab-separated text with CSV quote
 * rules, so a cell with a double quote is quoted (quotes doubled) instead of swallowing the
 * cells after it. A cell that starts like a formula (=, +, -, @) and is not a plain number gets a
 * leading apostrophe, the spreadsheet mark for "text", so it is shown and never evaluated.
 */
function spreadsheetCell(cell: string): string {
  let value = plainCell(cell);
  if (/^[=+\-@]/.test(value) && !NUMBER_LIKE.test(value)) value = `'${value}`;
  if (value.includes('"')) value = `"${value.replace(/"/g, '""')}"`;
  return value;
}

/**
 * The table as tab-separated text, header first: pasting it into Google Sheets, Excel or
 * Numbers fills one cell per value.
 */
export function tableToTsv(table: Pick<MarkdownTable, "header" | "rows">): string {
  return [table.header, ...table.rows].map((row) => row.map(spreadsheetCell).join("\t")).join("\n");
}
