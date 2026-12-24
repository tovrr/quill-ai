import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  attachmentKind,
  attachmentProblem,
  ATTACHMENT_TEXT,
  MAX_ATTACHMENT_BYTES,
  withRecentFilesOnly,
} from "@/lib/chat/attachment-types";
import { MAX_ATTACHMENT_TEXT_CHARS, prepareAttachments, type SavedFile } from "@/lib/chat/attachments";
import { docxText, xlsxText } from "@/lib/chat/office-text";

const PDF = Buffer.from("%PDF-1.4\n%%EOF");
const zip = async (files: Record<string, string>) => {
  const archive = new JSZip();
  for (const [path, content] of Object.entries(files)) archive.file(path, content);
  return archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};
const docx = (body: string) => zip({ "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>` });
const xlsx = () =>
  zip({
    "xl/workbook.xml":
      '<workbook><sheets><sheet name="Sales &amp; costs" sheetId="1" r:id="rId1"/><sheet name="Chart" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="chartsheets/c.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>Month</t></si><si><r><t>To</t></r><r><t>tal</t></r></si></sst>",
    "xl/styles.xml":
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0 &quot;days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"/><row r="3"><c r="A3" s="1"><v>46023</v></c><c r="B3" s="2"><v>46023</v></c><c r="C3"><f>A1*2</f><v>12.5</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" t="inlineStr"><is><t>note</t></is></c></row></sheetData></worksheet>',
  });

const part = (filename: string, mediaType: string, bytes: Buffer) => ({
  type: "file",
  filename,
  mediaType,
  url: `data:${mediaType || "application/octet-stream"};base64,${bytes.toString("base64")}`,
});
const ask = (...files: object[]) => ({ messages: [{ role: "user", parts: [...files, { type: "text", text: "Summarise" }] }] });
const partsOf = (prepared: Awaited<ReturnType<typeof prepareAttachments>>, index = 0) => prepared.body.messages![index].parts!;

describe("attachment types", () => {
  it("trusts a known extension over the type a phone sends", () => {
    expect(attachmentKind({ filename: "a.PDF", mediaType: "" })).toBe("pdf");
    expect(attachmentKind({ filename: "a.csv", mediaType: "application/vnd.ms-excel" })).toBe("text");
    expect(attachmentKind({ filename: "a.md", mediaType: "application/octet-stream" })).toBe("text");
    expect(attachmentKind({ mediaType: "image/jpg" })).toBe("image");
    expect(attachmentKind({ filename: "a.doc", mediaType: "application/msword" })).toBeNull();
    expect(attachmentKind({ filename: "a.constructor", mediaType: "" })).toBeNull();
  });

  it("refuses an unknown type or too many bytes before sending", () => {
    const file = (name: string, size: number) => ({ name, type: "", size });
    expect(attachmentProblem([file("a.pdf", MAX_ATTACHMENT_BYTES)])).toBeNull();
    expect(attachmentProblem([file("a.pdf", MAX_ATTACHMENT_BYTES), file("b.txt", 1)])).toEqual({
      text: ATTACHMENT_TEXT.tooLarge,
      values: { n: 3 },
    });
    expect(attachmentProblem([file("a.zip", 1)])).toEqual({ text: ATTACHMENT_TEXT.unsupported, values: { file: "a.zip" } });
  });

  it("keeps the newest files within what a request can carry", () => {
    const big = (name: string) => ({ type: "file", filename: name, url: `data:application/pdf;base64,${"A".repeat(4_000_000)}` });
    const [older, answer, newer] = withRecentFilesOnly([
      { role: "user", parts: [big("old.pdf")] },
      { role: "assistant", parts: [{ type: "text", text: "ok" }] },
      { role: "user", parts: [big("new.pdf")] },
    ]) as { parts: { type: string; text?: string }[] }[];
    expect(older.parts[0]).toMatchObject({ type: "text", text: expect.stringContaining("old.pdf") });
    expect(answer.parts).toEqual([{ type: "text", text: "ok" }]);
    expect(newer.parts[0].type).toBe("file");
  });
});

describe("Word and Excel", () => {
  it("reads paragraphs, tabs and tables of a Word file", async () => {
    const bytes = await docx(
      '<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Terms &amp; price</w:t></w:r></w:p><w:p/>' +
        "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t><w:tab/><w:t>C</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:delText>gone</w:delText></w:r></w:p>",
    );
    expect(await docxText(bytes, 1000)).toBe("Terms & price\n\nA\tB\tC");
  });

  it("reads sheets, shared texts, dates and empty cells of an Excel file", async () => {
    expect(await xlsxText(await xlsx(), 1000)).toBe("## Sales & costs\nMonth\t\tTotal\n2026-01-01\t46023\t12.5\tTRUE\tnote");
  });

  it("stops on a file that unpacks to too much", async () => {
    await expect(docxText(await docx("a".repeat(21_000_000)), 1000)).rejects.toThrow(/too large/);
  });
});

describe("prepareAttachments", () => {
  it("keeps a PDF and an image as files for the model", async () => {
    const prepared = await prepareAttachments(ask(part("doc.pdf", "", PDF), part("a.png", "image/png", Buffer.from("x"))), null);
    expect(prepared).toMatchObject({ refusal: null, hasModelFiles: true });
    expect(partsOf(prepared)).toEqual([
      part("doc.pdf", "application/pdf", PDF),
      part("a.png", "image/png", Buffer.from("x")),
      { type: "text", text: "Summarise" },
    ]);
  });

  it("turns a GIF into a PNG", async () => {
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).gif().toBuffer();
    const prepared = await prepareAttachments(ask(part("a.gif", "image/gif", gif)), null);
    expect(partsOf(prepared)[0]).toMatchObject({ mediaType: "image/png" });
  });

  it("turns Word, Excel and text files into text, and says when one is cut", async () => {
    const prepared = await prepareAttachments(
      ask(
        part("a.docx", "", await docx("<w:p><w:r><w:t>Hello</w:t></w:r></w:p>")),
        part("a.xlsx", "", await xlsx()),
        part("a.csv", "", Buffer.from([0x63, 0x61, 0x66, 0xe9])),
        part("a.txt", "text/plain", Buffer.from("b".repeat(MAX_ATTACHMENT_TEXT_CHARS + 1))),
      ),
      null,
    );
    expect(prepared).toMatchObject({ refusal: null, hasModelFiles: false });
    const texts = partsOf(prepared).map((p) => String(p.text));
    expect(texts[0]).toContain("Hello");
    expect(texts[1]).toContain("Sales & costs");
    expect(texts[2]).toContain("café");
    expect(texts[2]).not.toContain("only its beginning");
    expect(texts[3]).toContain("only its beginning");
  });

  it.each([
    ["old.doc", Buffer.from("x"), "cannot read old.doc"],
    ["bad.pdf", Buffer.from("not a pdf"), "could not open bad.pdf"],
    ["bad.docx", Buffer.from("not a zip"), "could not open bad.docx"],
    ["empty.txt", Buffer.alloc(0), "could not open empty.txt"],
  ])("refuses %s in the message to answer, and only names it in an older one", async (name, bytes, reason) => {
    const body = ask(part(name, "", bytes));
    expect((await prepareAttachments(body, null)).refusal).toContain(reason);

    const later = { messages: [...body.messages, { role: "user", parts: [{ type: "text", text: "And now?" }] }] };
    const prepared = await prepareAttachments(later, null);
    expect(prepared.refusal).toBeNull();
    expect(partsOf(prepared)[0].text).toContain(`The content of ${name} is not available`);
  });

  it("never sends a remote address to the model", async () => {
    const prepared = await prepareAttachments(ask({ type: "file", filename: "a.pdf", mediaType: "application/pdf", url: "https://example.test/a.pdf" }), null);
    expect(prepared.refusal).toContain("could not open a.pdf");
    expect(JSON.stringify(prepared.body)).not.toContain("example.test");
  });

  it("reads the saved files of a reopened conversation again", async () => {
    const saved: SavedFile = { id: "f1", mediaType: "application/pdf", dataBase64: PDF.toString("base64") };
    const body = ask({ type: "file", filename: "doc.pdf", mediaType: "application/pdf", url: "/api/files/f1" });
    const load = vi.fn(async () => [saved]);
    const prepared = await prepareAttachments(body, load);
    expect(load).toHaveBeenCalledWith(["f1"]);
    expect(partsOf(prepared).slice(0, 2)).toEqual([
      { type: "text", text: "[Attached earlier: doc.pdf (application/pdf), /api/files/f1]" },
      part("doc.pdf", "application/pdf", PDF),
    ]);
    expect((await prepareAttachments(body, null)).refusal).toContain("could not open doc.pdf");
  });
});
