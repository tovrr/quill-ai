import type { BuilderArtifactType } from "@/lib/builder/artifacts";
import { MAX_CAPTION_CHARS } from "@/lib/chat/generated-images";
import { withoutFilesNote } from "@/lib/chat/saved-files";
import { readSharedCreation } from "@/lib/chat/shared-creation";

export type SharedMessage =
  | { role: "user" | "assistant"; kind: "text"; text: string }
  | { role: "assistant"; kind: "artifact"; type: BuilderArtifactType; title: string | null };

/** The title shown for a chat without a readable one. The page translates it. */
export const UNTITLED_SHARED_CHAT = "Shared conversation";

export const FILE_NOT_SHARED_TEXT = "[File not shared]";

/** Saved by sanitizeStoredMessage for a message without text. */
const NO_TEXT_CONTENT = "[non-text content]";

export function imageNotSharedText(caption: string): string {
  const short = caption.trim().slice(0, MAX_CAPTION_CHARS);
  return short ? `[Image not shared: ${short}]` : "[Image not shared]";
}

/** A title made from a message without text is the start of its JSON: it says nothing to a reader. */
export function toSharedTitle(title: string): string {
  return /^\s*\{\s*"/.test(title) ? UNTITLED_SHARED_CHAT : title;
}

/** The form of a message sent to a reader of a shared chat: its text, or the name of what it created. */
export function toSharedMessage(role: "user" | "assistant", content: string, partsJson: unknown = null): SharedMessage {
  if (role === "user") return { role, kind: "text", text: withoutMedia(userText(content, partsJson)) };

  const creation = readSharedCreation(content);
  if (creation) return { role, kind: "artifact", ...creation };
  // The note about files that were not saved is for the owner.
  return { role, kind: "text", text: withoutMedia(withoutFilesNote(content)) };
}

/** What the user typed: the text parts of the message, without its attachments. */
function userText(content: string, partsJson: unknown): string {
  const parts = parseJson(partsJson);
  const typed = Array.isArray(parts) ? textOfParts(parts) : "";
  const text = typed || content;
  if (!text.trim() || text === NO_TEXT_CONTENT) return FILE_NOT_SHARED_TEXT;

  // Some stored messages are the JSON of their parts: only the text is kept.
  const stored = parseJson(text.trim());
  if (!isRecord(stored)) return text;
  const blocks = [stored.parts, stored.content].find(Array.isArray) as unknown[] | undefined;
  const onlyFiles = Array.isArray(parts) && !typed;
  if (!onlyFiles && !blocks?.some((block) => isRecord(block) && block.type !== "text")) return text;
  return textOfParts(blocks ?? []) || FILE_NOT_SHARED_TEXT;
}

function textOfParts(parts: unknown[]): string {
  return parts
    .map((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : ""))
    .filter((text) => text.trim())
    .join("\n");
}

const DATA_ADDRESS = /data:[\w.+-]+\/[\w.+-]+(?:;[\w.+=-]+)*;base64,[A-Za-z0-9+/=]+/gi;

/** `![caption](address "title")`, with one level of brackets inside each. Lengths are bounded. */
const IMAGE =
  /!\[((?:[^[\]]|\[[^[\]]{0,200}\]){0,1000})\]\((?:[^()\n]|\([^()\n]{0,200}\)){0,4000}\)/g;

/**
 * Images and files stay with the owner. The page itself also renders no image (MarkdownText with
 * `images={false}`); here their addresses are left out of what is sent.
 */
function withoutMedia(text: string): string {
  return text.replace(DATA_ADDRESS, FILE_NOT_SHARED_TEXT).replace(IMAGE, (_, caption: string) => imageNotSharedText(caption));
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
