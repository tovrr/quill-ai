import JSZip from "jszip";

/**
 * The text of a Word (.docx) or Excel (.xlsx) file: a zip of XML files. Layout, images, comments
 * and formulas are left out. Throws when the file is not one of these.
 */

/** Bytes that may still be unpacked. One object for all the files of a request. */
export type UnpackBudget = { left: number };
export const newUnpackBudget = (): UnpackBudget => ({ left: 20_000_000 });

export type OfficeText = {
  text: string;
  /** The file holds more than `text`. */
  cut: boolean;
};

const MAX_SHEETS = 50;
const MAX_COLUMNS = 1_000;

/** The start of an entry, as far as the budget goes. Null when the zip has no such entry. */
function readEntry(zip: JSZip, path: string, budget: UnpackBudget): Promise<{ xml: string; cut: boolean } | null> {
  const entry = zip.file(path);
  if (!entry) return Promise.resolve(null);
  if (budget.left <= 0) return Promise.resolve({ xml: "", cut: true });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let done = false;
    const finish = (cut: boolean) => {
      done = true;
      resolve({ xml: Buffer.concat(chunks).toString("utf8"), cut });
    };
    const stream = entry.nodeStream();
    stream.on("data", (chunk: Buffer) => {
      if (done) return;
      chunks.push(chunk.subarray(0, budget.left));
      budget.left -= chunk.length;
      if (budget.left > 0) return;
      stream.pause();
      finish(true);
    });
    stream.on("error", reject);
    stream.on("end", () => {
      if (!done) finish(false);
    });
  });
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

type XmlToken = { text: string } | { tag: string; attributes: string; kind: "open" | "close" | "empty" };

/** One pass over the XML, so that a malformed file costs no more time than a good one. */
function* xmlTokens(xml: string): Generator<XmlToken> {
  let position = 0;
  while (position < xml.length) {
    const start = xml.indexOf("<", position);
    if (start === -1) return;
    if (start > position) yield { text: xml.slice(position, start) };
    const end = xml.indexOf(">", start);
    if (end === -1) return;
    const closing = xml[start + 1] === "/";
    const empty = xml[end - 1] === "/";
    const inside = xml.slice(start + (closing ? 2 : 1), empty ? end - 1 : end);
    const space = inside.search(/\s/);
    const name = space === -1 ? inside : inside.slice(0, space);
    yield {
      tag: name.slice(name.indexOf(":") + 1),
      attributes: space === -1 ? "" : inside.slice(space),
      kind: closing ? "close" : empty ? "empty" : "open",
    };
    position = end + 1;
  }
}

const ATTRIBUTE_PATTERNS = new Map<string, RegExp>();

function attribute(attributes: string, name: string): string | null {
  let pattern = ATTRIBUTE_PATTERNS.get(name);
  if (!pattern) ATTRIBUTE_PATTERNS.set(name, (pattern = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`)));
  const match = pattern.exec(attributes);
  return match ? decodeXml(match[1] ?? match[2]) : null;
}

/** The text, up to `maxChars` characters. */
export async function docxText(bytes: Buffer, maxChars: number, budget = newUnpackBudget()): Promise<OfficeText> {
  const entry = await readEntry(await JSZip.loadAsync(bytes), "word/document.xml", budget);
  if (entry === null) throw new Error("Not a Word file");
  let out = "";
  let inText = false;
  for (const token of xmlTokens(entry.xml)) {
    if (out.length > maxChars) break;
    if ("text" in token) {
      if (inText) out += decodeXml(token.text);
    } else if (token.tag === "t") inText = token.kind === "open";
    // With attributes, `tab` is a tab stop of the paragraph style, not a character.
    else if (token.tag === "tab" && !token.attributes.trim()) out += "\t";
    else if (token.tag === "br" || (token.tag === "p" && token.kind !== "open")) out += "\n";
    else if (token.tag === "tc" && token.kind === "close") out = `${out.endsWith("\n") ? out.slice(0, -1) : out}\t`;
    else if (token.tag === "tr" && token.kind === "close") out += "\n";
  }
  return { text: out.slice(0, maxChars).trim(), cut: entry.cut || out.length > maxChars };
}

/** One line, no longer than what can be shown. */
const cellText = (value: string, maxChars: number): string => value.slice(0, maxChars + 1).replace(/\s+/g, " ");

function sharedStrings(xml: string, maxChars: number): string[] {
  const strings: string[] = [];
  let current = "";
  let inText = false;
  let phonetic = false;
  for (const token of xmlTokens(xml)) {
    if ("text" in token) {
      if (inText && !phonetic) current += decodeXml(token.text);
    } else if (token.tag === "t") inText = token.kind === "open";
    else if (token.tag === "rPh") phonetic = token.kind === "open";
    else if (token.tag === "si") {
      if (token.kind === "open") current = "";
      else strings.push(token.kind === "empty" ? "" : cellText(current, maxChars));
    }
  }
  return strings;
}

/** How a cell style shows a number that is a date or a time: Excel saves both as a number of days. */
type DateStyle = { date: boolean; time: "clock" | "elapsed" | null };

const BUILT_IN_DATES: Record<string, DateStyle> = Object.fromEntries([
  ...[14, 15, 16, 17].map((id) => [id, { date: true, time: null }]),
  ...[18, 19, 20, 21, 45, 47].map((id) => [id, { date: false, time: "clock" }]),
  [22, { date: true, time: "clock" }],
  [46, { date: false, time: "elapsed" }],
]);

function dateStyleOf(formatCode: string): DateStyle | null {
  // Texts, colours and currencies are not part of the date; [h], [m] and [s] count elapsed time.
  const code = formatCode
    .slice(0, 200)
    .replace(/"[^"]*"|\\.|\[(?!(?:h+|m+|s+)\])[^\]]*\]|AM\/PM|A\/P/gi, "")
    .toLowerCase();
  const elapsed = /\[[hms]/.test(code);
  const time = elapsed ? "elapsed" : /[hs]/.test(code) ? "clock" : null;
  // Next to hours or seconds, `m` is minutes.
  const date = /[yd]/.test(code) || (!time && code.includes("m"));
  return date || time ? { date, time } : null;
}

function dateStyles(xml: string): (DateStyle | null)[] {
  const custom = new Map<string, DateStyle | null>();
  const styles: (DateStyle | null)[] = [];
  let inCellFormats = false;
  for (const token of xmlTokens(xml)) {
    if ("text" in token) continue;
    if (token.tag === "numFmt") {
      custom.set(attribute(token.attributes, "numFmtId") ?? "", dateStyleOf(attribute(token.attributes, "formatCode") ?? ""));
    } else if (token.tag === "cellXfs") inCellFormats = token.kind === "open";
    else if (token.tag === "xf" && inCellFormats && token.kind !== "close") {
      const id = attribute(token.attributes, "numFmtId") ?? "0";
      styles.push(custom.get(id) ?? BUILT_IN_DATES[id] ?? null);
    }
  }
  return styles;
}

function excelDate(value: string, style: DateStyle, from1904: boolean): string {
  const days = Number(value) + (from1904 && style.date ? 1462 : 0);
  if (!Number.isFinite(days) || days < 0 || days > 2_958_466) return value;
  const minutes = Math.round(days * 1_440);
  const two = (n: number) => String(n).padStart(2, "0");
  if (!style.date) {
    const hours = Math.floor(minutes / 60);
    return `${two(style.time === "elapsed" ? hours : hours % 24)}:${two(minutes % 60)}`;
  }
  // Day 60 is 29 February 1900, which never existed: dates before it are left as numbers.
  if (days < 61) return value;
  const iso = new Date((minutes - 25_569 * 1_440) * 60_000).toISOString();
  return Number.isInteger(days) ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function columnIndex(reference: string | null): number | null {
  const letters = /^[A-Z]{1,3}/.exec(reference ?? "")?.[0];
  return letters ? [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1 : null;
}

/** Each sheet under its name, one line per row, cells separated by tabs. */
export async function xlsxText(bytes: Buffer, maxChars: number, budget = newUnpackBudget()): Promise<OfficeText> {
  const zip = await JSZip.loadAsync(bytes);
  const workbook = await readEntry(zip, "xl/workbook.xml", budget);
  const relations = await readEntry(zip, "xl/_rels/workbook.xml.rels", budget);
  if (workbook === null || relations === null) throw new Error("Not an Excel file");
  const stylesEntry = await readEntry(zip, "xl/styles.xml", budget);
  // Half at most for the shared texts, so that some room is left for the sheets that use them.
  const half = Math.ceil(Math.max(0, budget.left) / 2);
  const stringsBudget = { left: half };
  const stringsEntry = await readEntry(zip, "xl/sharedStrings.xml", stringsBudget);
  budget.left -= half - Math.max(0, stringsBudget.left);

  const strings = sharedStrings(stringsEntry?.xml ?? "", maxChars);
  const styles = dateStyles(stylesEntry?.xml ?? "");
  let cut = [workbook, relations, stylesEntry, stringsEntry].some((entry) => entry?.cut);

  const targets = new Map<string, string>();
  for (const token of xmlTokens(relations.xml)) {
    if ("tag" in token && token.tag === "Relationship") {
      const target = attribute(token.attributes, "Target") ?? "";
      targets.set(attribute(token.attributes, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    }
  }

  let from1904 = false;
  const sheets = new Map<string, string>();
  for (const token of xmlTokens(workbook.xml)) {
    if ("text" in token) continue;
    if (token.tag === "workbookPr") from1904 = /^(1|true)$/.test(attribute(token.attributes, "date1904") ?? "");
    if (token.tag !== "sheet" || token.kind === "close") continue;
    const target = targets.get(attribute(token.attributes, "r:id") ?? "");
    if (!target || sheets.has(target)) continue;
    if (sheets.size === MAX_SHEETS) {
      cut = true;
      break;
    }
    sheets.set(target, cellText(attribute(token.attributes, "name") ?? "Sheet", 100));
  }

  let out = "";
  for (const [target, name] of sheets) {
    if (out.length > maxChars) break;
    const sheet = await readEntry(zip, target, budget);
    // A sheet that holds only a chart has no cells.
    if (sheet === null) continue;
    cut ||= sheet.cut;
    out += `## ${name}\n`;

    let row: string[] = [];
    let rowChars = 0;
    let cell = { column: 0, type: "", style: 0, value: "" };
    let nextColumn = 0;
    let inValue = false;
    for (const part of xmlTokens(sheet.xml)) {
      if (out.length + rowChars > maxChars) break;
      if ("text" in part) {
        if (inValue) cell.value += decodeXml(part.text);
      } else if (part.tag === "v" || part.tag === "t") inValue = part.kind === "open";
      else if (part.tag === "c" && part.kind !== "close") {
        const column = columnIndex(attribute(part.attributes, "r")) ?? nextColumn;
        nextColumn = column + 1;
        cell = {
          column,
          type: attribute(part.attributes, "t") ?? "n",
          style: Number(attribute(part.attributes, "s") ?? 0),
          value: "",
        };
      } else if (part.tag === "c") {
        const { type, value, column } = cell;
        const style = styles[cell.style];
        const shown =
          type === "s"
            ? (strings[Number(value)] ?? "")
            : type === "b"
              ? value === "1" ? "TRUE" : "FALSE"
              : type === "n" && value && style
                ? excelDate(value, style, from1904)
                : cellText(value, maxChars);
        if (!shown) continue;
        if (column >= MAX_COLUMNS) {
          cut = true;
          continue;
        }
        while (row.length < column) row.push("");
        row[column] = shown;
        rowChars += shown.length + 1;
      } else if (part.tag === "row") {
        if (row.length > 0) out += `${row.join("\t")}\n`;
        row = [];
        rowChars = 0;
        nextColumn = 0;
      }
    }
    // The row being read when the text was cut.
    if (row.length > 0) out += `${row.join("\t")}\n`;
    out += "\n";
  }
  return { text: out.slice(0, maxChars).trim(), cut: cut || out.length > maxChars };
}
