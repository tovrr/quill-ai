import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  attachmentKind,
  attachmentProblem,
  ATTACHMENT_TEXT,
  MAX_ATTACHMENT_BYTES,
  regeneratePayload,
  withRecentFilesOnly,
} from "@/lib/chat/attachment-types";
import { APICallError } from "ai";
import { BUILDER_INCOMPLETE_TEXT, CHAT_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { fileRefusalText, MAX_ATTACHMENT_TEXT_CHARS, MAX_CONVERTED_BYTES, MAX_FILES_READ, MAX_SAVED_FILE_BYTES, MAX_SAVED_FILES, prepareAttachments, type SavedFile } from "@/lib/chat/attachments";
import { isSendBlocked } from "@/components/agent/TaskInput";
import { docxText, xlsxText } from "@/lib/chat/office-text";

// Large files and images: a busy machine needs more than the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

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

const workbook = (sheets: string[], options: { copies?: number; strings?: string; formats?: string[] } = {}) => {
  const listed = sheets.flatMap((_, i) => Array.from({ length: options.copies ?? 1 }, () => i + 1));
  return zip({
    "xl/workbook.xml": `<workbook><sheets>${listed.map((n, i) => `<sheet name="S${i + 1}" r:id="r${i}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${listed.map((n, i) => `<Relationship Id="r${i}" Target="worksheets/${n}.xml"/>`).join("")}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${options.strings ?? ""}</sst>`,
    "xl/styles.xml": `<styleSheet><numFmts>${(options.formats ?? []).map((code, i) => `<numFmt numFmtId="${200 + i}" formatCode="${code}"/>`).join("")}</numFmts><cellXfs>${(options.formats ?? []).map((_, i) => `<xf numFmtId="${200 + i}"/>`).join("")}</cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map((rows, i) => [`xl/worksheets/${i + 1}.xml`, `<worksheet><sheetData>${rows}</sheetData></worksheet>`])),
  });
};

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

describe("on the screen", () => {
  it("sends the files again with a regenerated answer", () => {
    const file = { type: "file" as const, mediaType: "application/pdf", filename: "a.pdf", url: "/api/files/f1" };
    const messages = [
      { id: "u1", role: "user" as const, parts: [file, { type: "text" as const, text: "Summarise" }] },
      { id: "u2", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] },
    ];
    expect(regeneratePayload(messages, { messageId: "u1", text: "Summarise" })).toEqual({ text: "Summarise", files: [file] });
    expect(regeneratePayload(messages, { messageId: "u2", text: "Hello" })).toEqual({ text: "Hello" });
  });

  it("blocks Send for a file that is refused", () => {
    const send = (name: string) => isSendBlocked({ text: "Summarise", files: [new File(["x"], name)] });
    expect(send("a.pdf")).toBe(false);
    expect(send("a.zip")).toBe(true);
    expect(isSendBlocked({ text: " ", files: [] })).toBe(true);
  });
});

describe("Word and Excel", () => {
  it("reads paragraphs, tabs and tables of a Word file", async () => {
    const bytes = await docx(
      '<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Terms &amp; price</w:t></w:r></w:p><w:p/>' +
        "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t><w:tab/><w:t>C</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:delText>gone</w:delText></w:r></w:p>",
    );
    expect(await docxText(bytes, 1000)).toEqual({ text: "Terms & price\n\nA\tB\tC", cut: false });
  });

  it("reads sheets, shared texts, dates and empty cells of an Excel file", async () => {
    expect(await xlsxText(await xlsx(), 1000)).toEqual({
      text: "## Sales & costs\nMonth\t\tTotal\n2026-01-01\t46023\t12.5\tTRUE\tnote",
      cut: false,
    });
  });

  it("reads the start of a very large file and says that it is cut", async () => {
    const word = await docxText(await docx(`<w:p><w:r><w:t>Start</w:t></w:r></w:p>${" ".repeat(21_000_000)}`), 1000);
    expect(word).toEqual({ text: "Start", cut: true });

    const strings = `<si><t>Month</t></si>${`<si><t>${"x".repeat(1000)}</t></si>`.repeat(21_000)}`;
    const excel = await xlsxText(await workbook(['<row><c t="s"><v>0</v></c><c><v>7</v></c></row>'], { strings }), 1000);
    expect(excel).toEqual({ text: "## S1\nMonth\t7", cut: true });
  });

  it("reads each sheet once, and a limited number of sheets and columns", async () => {
    const same = await workbook(["<row><c><v>1</v></c></row>"], { copies: 3 });
    expect(await xlsxText(same, 1000)).toEqual({ text: "## S1\n1", cut: false });

    const many = await xlsxText(await workbook(Array.from({ length: 60 }, (_, i) => `<row><c><v>${i}</v></c></row>`)), 10_000);
    expect(many.cut).toBe(true);
    expect(many.text.match(/^## /gm)).toHaveLength(50);

    const wide = await workbook(['<row><c r="A1"><v>1</v></c><c r="ZZZ1"><v>2</v></c></row><row><c r="ZZZ2"/></row>']);
    expect(await xlsxText(wide, 1000)).toEqual({ text: "## S1\n1", cut: true });
  });

  it("shows times, months and durations as they are read in Excel", async () => {
    const formats = ["h:mm", "mmm", "[h]:mm", "dd/mm/yyyy hh:mm", "0.00", "[Red]0 \\d"];
    const row = [0.375, 46023, 1.5, 46023.375, 0.375, 3].map((value, i) => `<c s="${i}"><v>${value}</v></c>`).join("");
    expect((await xlsxText(await workbook([`<row>${row}</row>`], { formats }), 1000)).text).toBe(
      "## S1\n09:00\t2026-01-01\t36:00\t2026-01-01 09:00\t0.375\t3",
    );
  });
});

describe("prepareAttachments", () => {
  it("keeps a PDF and an image as files for the model", async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).png().toBuffer();
    const prepared = await prepareAttachments(ask(part("doc.pdf", "", PDF), part("a.png", "image/png", png)), null);
    expect(prepared).toMatchObject({ refusal: null, newFiles: ["doc.pdf", "a.png"] });
    expect(partsOf(prepared)).toEqual([
      part("doc.pdf", "application/pdf", PDF),
      part("a.png", "image/png", png),
      { type: "text", text: "Summarise" },
    ]);
  });

  it("turns a GIF into a PNG", async () => {
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).gif().toBuffer();
    const prepared = await prepareAttachments(ask(part("a.gif", "image/gif", gif)), null);
    expect(partsOf(prepared)[0]).toMatchObject({ mediaType: "image/png" });
  });

  const square = (side: number) => sharp({ create: { width: side, height: side, channels: 3, background: "red" } });
  const brands = (...names: string[]) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(12 + 4 * names.length);
    return Buffer.concat([size, Buffer.from(`ftyp${names[0]}\0\0\0\0${names.slice(1).join("")}`), Buffer.alloc(40)]);
  };

  it.each(["a.png", "a.jpg", "a.webp", "a.heic", "a.gif", "a.avif", "a.tiff"])("reads a picture by its content, not by its name: %s", async (name) => {
    const sent = async (bytes: Buffer) => partsOf(await prepareAttachments(ask(part(name, "", bytes)), null))[0];
    const [png, jpeg, webp] = await Promise.all([square(2).png().toBuffer(), square(2).jpeg().toBuffer(), square(2).webp().toBuffer()]);
    expect(await sent(png)).toEqual(part(name, "image/png", png));
    expect(await sent(jpeg)).toEqual(part(name, "image/jpeg", jpeg));
    expect(await sent(webp)).toEqual(part(name, "image/webp", webp));
    expect((await sent(brands("heic", "mif1"))).mediaType).toBe("image/heic");
    expect((await sent(brands("mif1", "heic"))).mediaType).toBe("image/heic");
    expect((await sent(brands("mif1"))).mediaType).toBe("image/heif");

    for (const bytes of await Promise.all([square(2).gif().toBuffer(), square(16).avif({ effort: 0 }).toBuffer(), square(2).tiff().toBuffer()])) {
      const converted = await sent(bytes);
      expect(converted.mediaType).toBe("image/png");
      expect(converted.url).toMatch(/^data:image\/png;base64,iVBOR/);
    }

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
    for (const bytes of [svg, brands("isom", "mp42"), brands("qt  ")]) {
      expect((await prepareAttachments(ask(part(name, "", bytes)), null)).refusal).toContain(`could not open ${name}`);
    }
  });

  it.each(["a.gif", "a.png"])("has a size limit for each format, whatever the name: %s", async (name) => {
    const refusal = async (bytes: Buffer) => (await prepareAttachments(ask(part(name, "", bytes)), null)).refusal ?? "";
    // Only the size written in the header is changed: too large is refused before it is opened.
    const avif = (small: Buffer, side: number) => {
      const bytes = Buffer.from(small);
      const size = bytes.indexOf("ispe") + 8;
      bytes.writeUInt32BE(side, size);
      bytes.writeUInt32BE(side, size + 4);
      return bytes;
    };
    const plain = await square(16).avif({ effort: 0 }).toBuffer();
    expect(await refusal(avif(plain, 3_800))).not.toContain("too large");
    expect(await refusal(avif(plain, 4_000))).toBe(
      `The image ${name} is too large to be converted. Save it as PNG or JPEG, or make it smaller, then attach it again.`,
    );
    const deep = await square(16).avif({ effort: 0, bitdepth: 10 }).toBuffer();
    expect(await refusal(avif(deep, 2_600))).not.toContain("too large");
    expect(await refusal(avif(deep, 2_800))).toContain("too large to be converted");

    const gif = (width: number) => {
      const bytes = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
      // The canvas, then the frame.
      for (const at of [6, 32]) {
        bytes.writeUInt16LE(width, at);
        bytes.writeUInt16LE(6_400, at + 2);
      }
      return bytes;
    };
    expect(await refusal(gif(6_400))).toContain("too large to be converted");
    expect(await refusal(gif(6_200))).not.toContain("too large");
  });

  it("converts pictures one at a time, and goes on after one that fails", async () => {
    let running = 0;
    let most = 0;
    let calls = 0;
    const toBuffer = vi.spyOn(sharp.prototype, "toBuffer").mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      if (++calls === 1) throw new Error("timeout");
      return Buffer.from("png");
    });
    try {
      const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
      const answers = await Promise.all(Array.from({ length: 4 }, () => prepareAttachments(ask(part("a.gif", "", gif)), null)));
      expect(answers.map((answer) => answer.refusal === null).sort()).toEqual([false, true, true, true]);
      expect([most, calls]).toEqual([1, 4]);
    } finally {
      toBuffer.mockRestore();
    }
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
    expect(prepared).toMatchObject({ refusal: null, newFiles: [] });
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
    ["bad.png", Buffer.from("not an image"), "could not open bad.png"],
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

  const googleError = (message: string, statusCode = 400) =>
    new APICallError({ message, statusCode, url: "https://google.test", requestBodyValues: {}, responseBody: '{"status":"INVALID_ARGUMENT"}' });
  const refusedFilesText = (names: string[], message = "The document has no pages.") => fileRefusalText(googleError(message), names) ?? "";

  const failure = (value: string) => [{ role: "assistant", parts: [{ type: "text", text: value }] }];
  it.each([
    ["the model refused it", failure(refusedFilesText(["a.png", "doc.pdf"])), false],
    ["the file is too long for the model", failure(refusedFilesText(["doc.pdf"], "The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).")), false],
    ["the model refused another file", failure(refusedFilesText(["my doc.pdf"])), true],
    ["the chat failed for a moment", failure(CHAT_INCOMPLETE_TEXT.error), true],
    ["the page builder failed for a moment", failure(BUILDER_INCOMPLETE_TEXT.error), true],
    ["the answer was stopped", [], true],
    ["the model answered", failure("Five points"), true],
  ])("sends a file of an earlier message again unless the model refused it: %s", async (_name, answer, sent) => {
    const messages = [...ask(part("doc.pdf", "", PDF)).messages, ...answer, { role: "user", parts: [{ type: "text", text: "And now?" }] }];
    const prepared = await prepareAttachments({ messages }, null);
    expect(prepared).toMatchObject({ refusal: null, newFiles: [], olderFiles: sent ? ["doc.pdf"] : [] });
    expect(partsOf(prepared)[0].type).toBe(sent ? "file" : "text");
  });

  it("sends a refused file that the user attached again", async () => {
    const messages = [...ask(part("doc.pdf", "", PDF)).messages, ...failure(refusedFilesText(["doc.pdf"])), ...ask(part("doc.pdf", "", PDF)).messages];
    expect(await prepareAttachments({ messages }, null)).toMatchObject({ refusal: null, newFiles: ["doc.pdf"], olderFiles: [] });
  });

  it("keeps a file that the model answered about when a later one of the same name is refused", async () => {
    const doc = ask(part("doc.pdf", "", PDF)).messages;
    const next = { role: "user", parts: [{ type: "text", text: "And now?" }] };
    const answered = [...doc, ...failure("Five points")];
    const prepared = await prepareAttachments({ messages: [...answered, ...doc, ...failure(refusedFilesText(["doc.pdf"])), next] }, null);
    expect([partsOf(prepared, 0)[0].type, partsOf(prepared, 2)[0].type]).toEqual(["file", "text"]);

    // Only a file that no answer followed can still be refused.
    expect(await prepareAttachments({ messages: [...answered, next] }, null)).toMatchObject({ olderFiles: ["doc.pdf"], unreadFiles: [] });
    const failed = [...doc, ...failure(CHAT_INCOMPLETE_TEXT.error), ...ask(part("b.pdf", "", PDF)).messages];
    expect((await prepareAttachments({ messages: failed }, null)).unreadFiles.sort()).toEqual(["b.pdf", "doc.pdf"]);
  });

  it("names the files only for an error that is about them", () => {
    expect(fileRefusalText(googleError("The document has no pages."), ["a.pdf"])).toContain("could not open a.pdf");
    expect(fileRefusalText(googleError("The document exceeds the supported page limit of 1000."), ["a.pdf"])).toContain("a.pdf: it is too long");
    expect(fileRefusalText(googleError("The maximum number of pages is 1000."), ["a.pdf"])).toContain("a.pdf: it is too long");
    expect(fileRefusalText(googleError("The document has no pages."), [])).toBeNull();
    expect(fileRefusalText(googleError("API key not valid"), ["a.pdf"])).toBeNull();
    expect(fileRefusalText(googleError("Overloaded", 503), ["a.pdf"])).toBeNull();
    expect(fileRefusalText(new Error("network"), ["a.pdf"])).toBeNull();
  });

  it("reads a limited number of files and image size per request, newest first", async () => {
    const image = part("a.tiff", "image/tiff", await square(5_000).tiff({ compression: "deflate" }).toBuffer());
    const message = (...files: object[]) => ask(...files).messages[0];
    const older = await prepareAttachments({ messages: [message(image), message(image), message(image)] }, null);
    expect(older).toMatchObject({ refusal: null, newFiles: ["a.tiff"], olderFiles: ["a.tiff"] });
    expect((await prepareAttachments(ask(image, image, image), null)).refusal).toContain("are too large together");
    expect(MAX_CONVERTED_BYTES).toBeGreaterThan(4_960 * 7_016 * 3);

    const notes = Array.from({ length: MAX_FILES_READ + 1 }, () => part("a.txt", "", Buffer.from("a")));
    expect((await prepareAttachments(ask(...notes), null)).refusal).toContain("reads 20 files at most");
    expect((await prepareAttachments(ask(...notes.slice(1)), null)).refusal).toBeNull();
  });

  it("reads a limited number and size of saved files, newest first", async () => {
    const saved = (id: string) => ({ type: "file", filename: `${id}.txt`, mediaType: "text/plain", url: `/api/files/${id}` });
    const messages = Array.from({ length: MAX_SAVED_FILES + 2 }, (_, i) => ({ role: "user", parts: [saved(`f${i}`)] }));
    const load = vi.fn(async (ids: string[]) => ids.map((id) => ({ id, mediaType: "text/plain", dataBase64: "YQ==" })));
    await prepareAttachments({ messages }, load);
    expect(load.mock.calls[0][0]).toEqual(Array.from({ length: MAX_SAVED_FILES }, (_, i) => `f${MAX_SAVED_FILES + 1 - i}`));

    const big = Buffer.alloc(MAX_SAVED_FILE_BYTES * 0.6, "a").toString("base64");
    const prepared = await prepareAttachments({ messages: messages.slice(0, 2) }, async (ids) =>
      ids.map((id) => ({ id, mediaType: "text/plain", dataBase64: big })),
    );
    expect(partsOf(prepared, 1)[1].text).toContain("aaa");
    expect(partsOf(prepared, 0)[1].text).toContain("not available");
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
  it("sends once a saved file attached to two messages, without calling it unavailable", async () => {
    const saved = { type: "file", filename: "doc.pdf", mediaType: "application/pdf", url: "/api/files/f1" };
    const messages = [ask(saved).messages[0], ask(saved).messages[0]];
    const prepared = await prepareAttachments({ messages }, async () => [{ id: "f1", mediaType: "application/pdf", dataBase64: PDF.toString("base64") }]);
    expect(partsOf(prepared, 0)[0].text).toContain("the same file as elsewhere");
    expect(partsOf(prepared, 1)[1].type).toBe("file");
  });
});
