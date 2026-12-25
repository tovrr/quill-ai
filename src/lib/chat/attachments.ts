import { APICallError, type ModelMessage } from "ai";
import type { ChatRequestBody, ChatRequestMessage, ChatRequestPart } from "@/lib/chat-request";
import {
  ATTACHMENT_TEXT,
  attachmentKind,
  attachmentMediaType,
} from "@/lib/chat/attachment-types";
import { reasonOfNotice } from "@/lib/agent/incomplete-answer";
import { docxText, newUnpackBudget, xlsxText, type UnpackBudget } from "@/lib/chat/office-text";

/**
 * Turns the files of a chat request into what the model reads: a PDF or an image stays a file, the
 * other types become text. A file that cannot be read is refused when it is in the message to
 * answer, and named in one line when it is older, so that the model never guesses.
 */

/** About 15,000 tokens. The model is told when the rest is left out. */
export const MAX_ATTACHMENT_TEXT_CHARS = 60_000;

/** Saved files read again for a reopened conversation, newest first. */
export const MAX_SAVED_FILES = 10;
export const MAX_SAVED_FILE_BYTES = 10_000_000;

const SAVED_FILE = /^\/api\/files\/([\w-]{1,80})$/;

export type SavedFile = { id: string; mediaType: string; dataBase64: string };

export type PreparedAttachments = {
  /** The request with its files ready for the model. Not for saving: use the original one. */
  body: ChatRequestBody;
  /** Why the message to answer is refused, to show to the user. */
  refusal: string | null;
  /** The PDFs and images of the message to answer: only a model that reads files can answer it. */
  newFiles: string[];
  /** Those of earlier messages, still sent. */
  olderFiles: string[];
  /** Of both, those that the model has not answered about yet: the only ones it can still refuse. */
  unreadFiles: string[];
};

type FilePart = ChatRequestPart & { url?: unknown; mediaType?: unknown; filename?: unknown };

const isFile = (part: ChatRequestPart | null | undefined): part is FilePart => part?.type === "file";
const text = (value: string): ChatRequestPart => ({ type: "text", text: value });
const unavailable = (name: string) => `[The content of ${name} is not available to you. If the user asks about it, say so and ask them to attach it again.]`;
// One line, without brackets: the name is written by the user inside our own line.
const nameOf = (part: FilePart): string =>
  (typeof part.filename === "string" && part.filename.replace(/[\s[\]]+/g, " ").trim().slice(0, 200)) || "attachment";

function decodeDataUrl(url: string): Buffer | null {
  const comma = url.indexOf(",");
  if (comma === -1) return null;
  try {
    const payload = url.slice(comma + 1);
    return /;base64$/i.test(url.slice(0, comma)) ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload));
  } catch {
    return null;
  }
}

function plainText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  // A zero byte is not text: a file of another type under a text name.
  if (bytes.includes(0)) throw new Error("Not a text file");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // CSV files saved by Excel on Windows.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** What reading the files of one request may use, all files together. */
type ReadBudget = { files: number; pixels: number; unpack: UnpackBudget };
export const MAX_FILES_READ = 20;
/** Room for one A4 page scanned at 600 dpi. */
export const MAX_CONVERTED_PIXELS = 40_000_000;

const loadSharp = async () => (await import("sharp")).default;

/** The parts for the model, or null when the file cannot be opened. */
async function readFile(
  name: string,
  mediaType: string,
  bytes: Buffer,
  budget: ReadBudget,
): Promise<ChatRequestPart[] | "tooManyFiles" | "imageTooLarge" | null> {
  const kind = attachmentKind({ filename: name, mediaType });
  if (!kind || bytes.length === 0) return null;
  if (budget.files <= 0) return "tooManyFiles";
  budget.files -= 1;
  const type = attachmentMediaType({ filename: name, mediaType });
  const file = (fileType: string, data: Buffer): ChatRequestPart[] => [
    { type: "file", mediaType: fileType, filename: name, url: `data:${fileType};base64,${data.toString("base64")}` },
  ];
  try {
    if (kind === "image") {
      // The image library here does not open every HEIC photo that the model reads.
      if (type !== "image/heic" && type !== "image/heif") await (await loadSharp())(bytes).metadata();
      return file(type, bytes);
    }
    if (kind === "pdf") return bytes.subarray(0, 1024).includes("%PDF-") ? file(type, bytes) : null;
    if (kind === "convertible-image") {
      const picture = (await loadSharp())(bytes);
      const { width, height } = await picture.metadata();
      if (width * height > budget.pixels) return "imageTooLarge";
      budget.pixels -= width * height;
      picture.resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true });
      return file("image/png", await picture.png().toBuffer());
    }
    const whole = kind === "text" ? plainText(bytes).trim() : "";
    const { text: content, cut } =
      kind === "docx"
        ? await docxText(bytes, MAX_ATTACHMENT_TEXT_CHARS, budget.unpack)
        : kind === "xlsx"
          ? await xlsxText(bytes, MAX_ATTACHMENT_TEXT_CHARS, budget.unpack)
          : { text: whole.slice(0, MAX_ATTACHMENT_TEXT_CHARS), cut: whole.length > MAX_ATTACHMENT_TEXT_CHARS };
    if (!content && !cut) return null;
    const note = cut ? "\n\n[The file is longer: only its beginning is above. Say so in your answer.]" : "";
    return [text(`[Attached file: ${name} (${type})]\n\n${content}${note}`)];
  } catch {
    return null;
  }
}

async function loadSavedFiles(
  messages: readonly ChatRequestMessage[],
  load: ((ids: string[]) => Promise<SavedFile[]>) | null,
): Promise<Map<string, SavedFile>> {
  const ids = new Set<string>();
  for (const message of [...messages].reverse()) {
    if (message.role !== "user") continue;
    for (const part of message.parts ?? []) {
      const id = isFile(part) && typeof part.url === "string" ? SAVED_FILE.exec(part.url)?.[1] : undefined;
      if (id && ids.size < MAX_SAVED_FILES) ids.add(id);
    }
  }
  if (!load || ids.size === 0) return new Map();
  try {
    const found = new Map((await load([...ids])).map((file) => [file.id, file]));
    const kept = new Map<string, SavedFile>();
    let size = 0;
    for (const id of ids) {
      const file = found.get(id);
      if (!file) continue;
      size += (file.dataBase64.length * 3) / 4;
      if (size > MAX_SAVED_FILE_BYTES) break;
      kept.set(id, file);
    }
    return kept;
  } catch {
    // Without the files the conversation goes on: each one is named to the model.
    console.error(JSON.stringify({ event: "chat.saved_files_failed" }));
    return new Map();
  }
}

const REFUSED_BY_MODEL = [ATTACHMENT_TEXT.unreadable, ATTACHMENT_TEXT.tooLong];

/**
 * What the user reads, and the chat keeps, when the model refuses the files it had not read yet.
 * Null for any other error: a file that the model already answered about is not at fault.
 */
export function fileRefusalText(error: unknown, unreadFiles: readonly string[]): string | null {
  if (
    unreadFiles.length === 0 ||
    !APICallError.isInstance(error) ||
    error.statusCode !== 400 ||
    !/INVALID_ARGUMENT/.test(error.responseBody ?? "") ||
    /api.?key/i.test(error.message)
  ) {
    return null;
  }
  const tooLong = /(token|page).*(exceed|maximum|limit)|(exceed|maximum|limit).*(token|page)/i.test(error.message);
  const reason = tooLong ? ATTACHMENT_TEXT.tooLong : ATTACHMENT_TEXT.unreadable;
  return reason.replace("{file}", () => unreadFiles.join(", "));
}

const messageTexts = (message: ChatRequestMessage): string[] =>
  (message.parts?.map((part) => part.text) ?? [message.content])
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);

/**
 * The names in a `fileRefusalText` answer. A refused file stays out of the later messages, which
 * would all fail with it. After any other failure (provider down, answer stopped) it is sent again.
 */
function refusedNames(message: ChatRequestMessage): string | null {
  if (message.role !== "assistant") return null;
  for (const line of messageTexts(message)) {
    for (const reason of REFUSED_BY_MODEL) {
      const [before, after] = reason.split("{file}");
      if (line.startsWith(before) && line.endsWith(after)) return line.slice(before.length, -after.length);
    }
  }
  return null;
}

/** The model wrote something: it accepted every file sent before this message. */
const isModelAnswer = (message: ChatRequestMessage): boolean =>
  message.role === "assistant" && messageTexts(message).some((value) => reasonOfNotice(value) !== "error");

/** For a model that reads text only: older PDFs and images are named instead of sent. */
export function withoutModelFiles(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.map((message) =>
    message.role === "user" && Array.isArray(message.content)
      ? {
          ...message,
          content: message.content.map((part) =>
            part.type === "file" || part.type === "image"
              ? { type: "text" as const, text: unavailable((part.type === "file" && part.filename) || "attachment") }
              : part,
          ),
        }
      : message,
  );
}

export async function prepareAttachments(
  body: ChatRequestBody,
  /** Reads files saved in this conversation, for its owner only. Null for a guest. */
  load: ((ids: string[]) => Promise<SavedFile[]>) | null,
): Promise<PreparedAttachments> {
  const messages = body.messages ?? [];
  if (!messages.some((message) => message.parts?.some(isFile))) {
    return { body, refusal: null, newFiles: [], olderFiles: [], unreadFiles: [] };
  }

  const saved = await loadSavedFiles(messages, load);
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  let refusal: string | null = null;
  const newFiles: string[] = [];
  const olderFiles: string[] = [];
  const unreadFiles: string[] = [];
  const sentLater = new Set<string>();
  let refusedLater = "";
  let answeredLater = false;
  const budget: ReadBudget = { files: MAX_FILES_READ, pixels: MAX_CONVERTED_PIXELS, unpack: newUnpackBudget() };

  const prepared: ChatRequestMessage[] = [];
  // Newest first: the message to answer has the first claim on the budget.
  for (const [index, message] of [...messages.entries()].reverse()) {
    const refused = refusedNames(message);
    if (refused !== null) {
      refusedLater += `, ${refused}, `;
    } else if (isModelAnswer(message)) {
      // A later refusal is about files sent after this answer, even under the same name.
      refusedLater = "";
      answeredLater = true;
    }
    if (!message.parts?.some(isFile)) {
      prepared.unshift(message);
      continue;
    }
    const parts: ChatRequestPart[] = [];
    for (const part of message.parts) {
      if (!isFile(part)) {
        parts.push(part);
        continue;
      }
      const name = nameOf(part);
      const url = typeof part.url === "string" ? part.url : "";
      const savedId = SAVED_FILE.exec(url)?.[1] ?? "";
      const savedFile = saved.get(savedId);
      // Once is enough for the model.
      saved.delete(savedId);
      if (sentLater.has(savedId)) {
        parts.push(text(`[Attached here too: ${name}, the same file as elsewhere in this conversation.]`));
        continue;
      }
      const mediaType = savedFile?.mediaType ?? (typeof part.mediaType === "string" ? part.mediaType : "");
      const bytes = savedFile
        ? Buffer.from(savedFile.dataBase64, "base64")
        : url.startsWith("data:")
          ? decodeDataUrl(url)
          : null;

      // The address of a saved image is what the page builder writes in a page (page-images.ts).
      if (SAVED_FILE.test(url)) parts.push(text(`[Attached earlier: ${name} (${mediaType || "file"}), ${url}]`));

      const read = message.role === "user" && bytes && !refusedLater.includes(`, ${name}, `) ? await readFile(name, mediaType, bytes, budget) : null;
      if (Array.isArray(read)) {
        parts.push(...read);
        if (savedId) sentLater.add(savedId);
        if (read.some(isFile)) {
          (index === lastUser ? newFiles : olderFiles).push(name);
          if (!answeredLater) unreadFiles.push(name);
        }
        continue;
      }
      if (index === lastUser) {
        refusal ??=
          read === "tooManyFiles"
            ? ATTACHMENT_TEXT.tooManyFiles.replace("{n}", String(MAX_FILES_READ))
            : ATTACHMENT_TEXT[
                read ?? (attachmentKind({ filename: name, mediaType }) ? "unreadable" : "unsupported")
              ].replace("{file}", () => name);
      }
      parts.push(text(unavailable(name)));
    }
    prepared.unshift({ ...message, parts });
  }

  return { body: { ...body, messages: prepared }, refusal, newFiles, olderFiles, unreadFiles };
}
