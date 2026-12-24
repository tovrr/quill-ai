import JSZip from "jszip";

/**
 * The text of a Word (.docx) or Excel (.xlsx) file: a zip of XML files. Layout, images, comments
 * and formulas are left out. Throws when the file is not one of these.
 */

/** A small zip can unpack to gigabytes: reading stops here. */
const MAX_UNPACKED_BYTES = 20_000_000;

function readEntry(zip: JSZip, path: string): Promise<string | null> {
  const entry = zip.file(path);
  if (!entry) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = entry.nodeStream();
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_UNPACKED_BYTES) {
        stream.pause();
        reject(new Error("Office file too large once unpacked"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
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

function attribute(attributes: string, name: string): string | null {
  const match = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return match ? decodeXml(match[1] ?? match[2]) : null;
}

/** The text, up to a little over `maxChars` characters. */
export async function docxText(bytes: Buffer, maxChars: number): Promise<string> {
  const xml = await readEntry(await JSZip.loadAsync(bytes), "word/document.xml");
  if (xml === null) throw new Error("Not a Word file");
  let out = "";
  let inText = false;
  for (const token of xmlTokens(xml)) {
    if (out.length > maxChars) break;
    if ("text" in token) {
      if (inText) out += decodeXml(token.text);
    } else if (token.tag === "t") inText = token.kind === "open";
    // With attributes, `tab` is a tab stop of the paragraph style, not a character.
    else if (token.tag === "tab" && !token.attributes.trim()) out += "\t";
    else if (token.tag === "br" || (token.tag === "p" && token.kind !== "open")) out += "\n";
    else if (token.tag === "tc" && token.kind === "close") out = `${out.replace(/\n$/, "")}\t`;
    else if (token.tag === "tr" && token.kind === "close") out += "\n";
  }
  return out.trim();
}

function sharedStrings(xml: string): string[] {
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
      else strings.push(token.kind === "empty" ? "" : current);
    }
  }
  return strings;
}

/** For each cell style, whether it shows a date: Excel saves a date as a number of days. */
function dateStyles(xml: string): boolean[] {
  const customDates = new Set<string>();
  const styles: boolean[] = [];
  let inCellFormats = false;
  for (const token of xmlTokens(xml)) {
    if ("text" in token) continue;
    if (token.tag === "numFmt") {
      const code = (attribute(token.attributes, "formatCode") ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
      if (/[yd]/i.test(code)) customDates.add(attribute(token.attributes, "numFmtId") ?? "");
    } else if (token.tag === "cellXfs") inCellFormats = token.kind === "open";
    else if (token.tag === "xf" && inCellFormats && token.kind !== "close") {
      const id = attribute(token.attributes, "numFmtId") ?? "0";
      styles.push(customDates.has(id) || (Number(id) >= 14 && Number(id) <= 17) || id === "22");
    }
  }
  return styles;
}

function excelDate(value: string, from1904: boolean): string {
  const days = Number(value) + (from1904 ? 1462 : 0);
  // Day 60 is 29 February 1900, which never existed: dates before it are left as numbers.
  if (!Number.isFinite(days) || days < 61 || days > 2_958_466) return value;
  const iso = new Date(Math.round((days - 25_569) * 86_400) * 1000).toISOString();
  return Number.isInteger(days) ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function columnIndex(reference: string | null): number | null {
  const letters = /^[A-Z]{1,3}/.exec(reference ?? "")?.[0];
  return letters ? [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1 : null;
}

/** Each sheet under its name, one line per row, cells separated by tabs. */
export async function xlsxText(bytes: Buffer, maxChars: number): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const [workbook, relations, stringsXml, stylesXml] = await Promise.all([
    readEntry(zip, "xl/workbook.xml"),
    readEntry(zip, "xl/_rels/workbook.xml.rels"),
    readEntry(zip, "xl/sharedStrings.xml"),
    readEntry(zip, "xl/styles.xml"),
  ]);
  if (workbook === null || relations === null) throw new Error("Not an Excel file");

  const strings = sharedStrings(stringsXml ?? "");
  const isDate = dateStyles(stylesXml ?? "");
  const targets = new Map<string, string>();
  for (const token of xmlTokens(relations)) {
    if ("tag" in token && token.tag === "Relationship") {
      const target = attribute(token.attributes, "Target") ?? "";
      targets.set(attribute(token.attributes, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    }
  }

  let from1904 = false;
  let out = "";
  for (const token of xmlTokens(workbook)) {
    if (out.length > maxChars) break;
    if ("text" in token) continue;
    if (token.tag === "workbookPr") from1904 = /^(1|true)$/.test(attribute(token.attributes, "date1904") ?? "");
    if (token.tag !== "sheet" || token.kind === "close") continue;
    const xml = await readEntry(zip, targets.get(attribute(token.attributes, "r:id") ?? "") ?? "");
    // A sheet that holds only a chart has no cells.
    if (xml === null) continue;
    out += `## ${attribute(token.attributes, "name") ?? "Sheet"}\n`;

    let row: string[] = [];
    let cell = { column: 0, type: "", style: 0, value: "" };
    let inValue = false;
    for (const part of xmlTokens(xml)) {
      if (out.length > maxChars) break;
      if ("text" in part) {
        if (inValue) cell.value += decodeXml(part.text);
      } else if (part.tag === "v" || part.tag === "t") inValue = part.kind === "open";
      else if (part.tag === "c" && part.kind === "open") {
        cell = {
          column: columnIndex(attribute(part.attributes, "r")) ?? row.length,
          type: attribute(part.attributes, "t") ?? "n",
          style: Number(attribute(part.attributes, "s") ?? 0),
          value: "",
        };
      } else if (part.tag === "c" && part.kind === "close") {
        const { type, value } = cell;
        const shown =
          type === "s"
            ? (strings[Number(value)] ?? "")
            : type === "b"
              ? value === "1" ? "TRUE" : "FALSE"
              : type === "n" && value && isDate[cell.style]
                ? excelDate(value, from1904)
                : value;
        while (row.length < cell.column) row.push("");
        row[cell.column] = shown.replace(/\s*\n\s*/g, " ");
      } else if (part.tag === "row") {
        if (part.kind === "close" && row.some(Boolean)) out += `${row.join("\t").trimEnd()}\n`;
        row = [];
      }
    }
    out += "\n";
  }
  return out.trim();
}
