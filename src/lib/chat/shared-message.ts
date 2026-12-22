import { parseBuilderArtifact, type BuilderArtifactType } from "@/lib/builder/artifacts";

export type SharedMessage =
  | { role: "user" | "assistant"; kind: "text"; text: string }
  | { role: "assistant"; kind: "artifact"; type: BuilderArtifactType; title: string | null };

export const FILE_NOT_SHARED_TEXT = "[File not shared]";

export function imageNotSharedText(caption: string): string {
  return caption.trim() ? `[Image not shared: ${caption.trim()}]` : "[Image not shared]";
}

/** The form of a message sent to a reader of a shared chat: its text, or the name of what it created. */
export function toSharedMessage(role: "user" | "assistant", content: string, partsJson: unknown = null): SharedMessage {
  if (role === "user") return { role, kind: "text", text: withoutMedia(userText(content, partsJson)) };

  const artifact = parseBuilderArtifact(content);
  if (artifact) return { role, kind: "artifact", type: artifact.type, title: artifact.title?.trim() || null };
  if (/<quill-artifact|"artifactVersion"\s*:/i.test(content)) {
    return { role, kind: "artifact", type: unfinishedArtifactType(content), title: null };
  }
  return { role, kind: "text", text: withoutMedia(content) };
}

/** A creation that was cut off or badly formed is named like the others, never shown as code. */
function unfinishedArtifactType(content: string): BuilderArtifactType {
  const type = content.match(/"type"\s*:\s*"(page|react-app|nextjs-bundle|document)"/)?.[1];
  return (type as BuilderArtifactType | undefined) ?? "document";
}

/** What the user typed: the text parts of the message, without its attachments. */
function userText(content: string, partsJson: unknown): string {
  const parts = parseJson(partsJson);
  const text = Array.isArray(parts) ? textOfParts(parts) : content;
  if (!text.trim()) return FILE_NOT_SHARED_TEXT;

  // Some stored messages are the JSON of their parts: only the text is kept.
  const stored = parseJson(text.trim());
  if (!isRecord(stored)) return text;
  const blocks = [stored.parts, stored.content].find(Array.isArray) as unknown[] | undefined;
  if (!blocks?.some((block) => isRecord(block) && block.type !== "text")) return text;
  return textOfParts(blocks) || FILE_NOT_SHARED_TEXT;
}

function textOfParts(parts: unknown[]): string {
  return parts
    .map((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : ""))
    .filter((text) => text.trim())
    .join("\n");
}

/**
 * Images and files stay with the owner. The page itself also renders no image (MarkdownText with
 * `images={false}`); here their addresses are left out of what is sent.
 */
function withoutMedia(text: string): string {
  return text
    .replace(/!+\[([^\]]*)\]\([^)]*\)/g, (_, caption: string) => imageNotSharedText(caption))
    .replace(/data:[\w.+-]+\/[\w.+-]+(?:;[\w.+=-]+)*;base64,[A-Za-z0-9+/=]+/gi, FILE_NOT_SHARED_TEXT);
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
