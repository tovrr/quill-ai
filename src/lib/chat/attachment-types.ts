import type { FileUIPart, UIMessage } from "ai";

/**
 * Which attached files Nirlo can read, for the screen (refused before they are sent) and for the
 * server (src/lib/chat/attachments.ts). No server import here.
 */

/** `pdf` and `image` go to the model as files; the others are turned into text or an image first. */
export type AttachmentKind = "pdf" | "image" | "convertible-image" | "docx" | "xlsx" | "text";

export const ATTACHMENT_ACCEPT = "image/*,.pdf,.txt,.md,.csv,.json,.docx,.xlsx";

/**
 * Most bytes of files in one message. Vercel refuses a request body over 4.5 MB before our code
 * runs, and a file grows by a third once written as base64.
 */
export const MAX_ATTACHMENT_BYTES = 3_000_000;

export const ATTACHMENT_TEXT = {
  unsupported:
    "Nirlo cannot read {file}. Attach a PDF, an image, a Word (.docx) or Excel (.xlsx) file, or a text file (TXT, Markdown, CSV, JSON).",
  unreadable: "Nirlo could not open {file}. It may be empty, damaged or password-protected. Check it, then attach it again.",
  notSaved: "{file} was not saved in this conversation. Attach it again.",
  tooLarge: "Your files are too large: {n} MB at most per message. Attach a smaller file.",
  tooManyFiles: "Nirlo reads {n} files at most per message. Remove some of them, then try again.",
  imageTooLarge: "The image {file} is too large to be converted. Save it as PNG or JPEG, or make it smaller, then attach it again.",
  imagesTooLarge: "The GIF, AVIF and TIFF images in this message are too large together. Send them in separate messages, or save them as PNG or JPEG.",
  tooLong: "Nirlo could not read {file}: it is too long for this AI model. Attach a shorter file.",
  textOnlyModel: "The AI model used here cannot read PDFs or images. Paste the text into your message instead.",
} as const;

const MODEL_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"]);
const CONVERTIBLE_IMAGE_TYPES = new Set(["image/gif", "image/avif", "image/tiff"]);
const TEXT_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-javascript",
  "application/csv",
  "image/svg+xml",
]);

/** Phones often send a file with no type, or a wrong one: a known extension wins. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  gif: "image/gif",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export function attachmentMediaType(file: { filename?: string; mediaType?: string }): string {
  const extension = /\.([a-z0-9]+)$/i.exec(file.filename?.trim() ?? "")?.[1]?.toLowerCase() ?? "";
  const declared = (file.mediaType ?? "").split(";")[0].trim().toLowerCase();
  const known = Object.hasOwn(TYPE_BY_EXTENSION, extension) ? TYPE_BY_EXTENSION[extension] : undefined;
  return known ?? (declared === "image/jpg" ? "image/jpeg" : declared);
}

/** Null for a file Nirlo cannot read. */
export function attachmentKind(file: { filename?: string; mediaType?: string }): AttachmentKind | null {
  const type = attachmentMediaType(file);
  if (type === TYPE_BY_EXTENSION.pdf) return "pdf";
  if (type === TYPE_BY_EXTENSION.docx) return "docx";
  if (type === TYPE_BY_EXTENSION.xlsx) return "xlsx";
  if (MODEL_IMAGE_TYPES.has(type)) return "image";
  if (CONVERTIBLE_IMAGE_TYPES.has(type)) return "convertible-image";
  return type.startsWith("text/") || TEXT_TYPES.has(type) ? "text" : null;
}

export type AttachmentProblem =
  | { text: typeof ATTACHMENT_TEXT.unsupported; values: { file: string } }
  | { text: typeof ATTACHMENT_TEXT.tooLarge; values: { n: number } };

/** Why these files cannot be sent, or null. */
export function attachmentProblem(files: readonly { name: string; type: string; size: number }[]): AttachmentProblem | null {
  const refused = files.find((file) => !attachmentKind({ filename: file.name, mediaType: file.type }));
  if (refused) return { text: ATTACHMENT_TEXT.unsupported, values: { file: refused.name } };
  if (files.reduce((total, file) => total + file.size, 0) > MAX_ATTACHMENT_BYTES) {
    return { text: ATTACHMENT_TEXT.tooLarge, values: { n: MAX_ATTACHMENT_BYTES / 1_000_000 } };
  }
  return null;
}

/** Room for the largest message allowed, as base64 with its data: prefixes. */
const MAX_REQUEST_FILE_CHARS = Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 50_000;

type FilePart = { type?: unknown; url?: unknown; filename?: unknown };

/**
 * The browser sends the whole conversation each time, files included. The newest files are kept
 * within what a request can carry; an older one is replaced by a line that says so to the model.
 */
export function withRecentFilesOnly(messages: readonly unknown[]): unknown[] {
  let room = MAX_REQUEST_FILE_CHARS;
  const kept: unknown[] = [];
  for (const message of [...messages].reverse()) {
    const parts = (message as { parts?: unknown } | null)?.parts;
    if (!Array.isArray(parts)) {
      kept.unshift(message);
      continue;
    }
    const nextParts = parts.map((part: FilePart | null) => {
      if (part?.type !== "file" || typeof part.url !== "string" || !part.url.startsWith("data:")) return part;
      room -= part.url.length;
      if (room >= 0) return part;
      const name = typeof part.filename === "string" && part.filename ? part.filename : "attachment";
      return {
        type: "text",
        text: `[Attached earlier: ${name}. Its content is no longer sent: ask the user to attach it again if you need it.]`,
      };
    });
    kept.unshift({ ...(message as object), parts: nextParts });
  }
  return kept;
}

/** What "Regenerate" sends again: the text of the message, and its files if it has some. */
export function regeneratePayload(
  messages: readonly UIMessage[],
  target: { messageId: string; text: string },
): { text: string; files?: FileUIPart[] } {
  const files = messages.find((message) => message.id === target.messageId)?.parts.filter((part) => part.type === "file") ?? [];
  return files.length > 0 ? { text: target.text, files } : { text: target.text };
}
