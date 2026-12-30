import { inferBundleTypeFromFiles, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { hasTaggedFiles } from "@/lib/builder/tagged-files";

export type SharedCreation = { type: BuilderArtifactType; title: string | null };

const TAG = /<quill-artifact[^<>]{0,200}>/gi;
const HTML = /"html"\s*:|<html|<!doctype html/i;
const VERSION_KEY = /"artifactVersion"\s*:/i;
const PAGE_TYPE = /"type"\s*:\s*"page"/i;
const FILES_KEY = /"files"\s*:\s*\{\s*"/i;
/** The first file of a "files" key, with a quote or a colon missing around its name. */
const BROKEN_FILE =
  /"files"\s*:\s*\{\s*"[^"\n:]{1,200}(?::\s*"|"\s*"|"\s*:\s*\\"|"\s*:\s*[^\s"{[<.][^"\n]*(?:\\"|"\s*[,}]))/i;
const TEXT_ENTRY = /"([^"\n]+)"(?=(\s*:\s*"))/g;
const FILE_NAME = /\.(?:tsx?|jsx?|s?css|json|md|html)$/i;
/** What follows the last file of a map for the chat: another file, or the end of the answer. */
const NEXT_FILE = /"\s*,\s*"[^"\n]+\.(?:tsx?|jsx?|[mc]js|s?css|json|md|html|svg)"\s*:/i;
const JSON_START = /\{\s*"/;
const TYPES: readonly string[] = ["page", "react-app", "nextjs-bundle", "document"] satisfies BuilderArtifactType[];

/** What a path or a short text does not hold, and a line of code does. */
const CODE_SIGN = /^\s*(?:import|export|const|let|function|class) |\w\(|[;{}<>]|\s=|=(?:[\s"'\\]|$)|\([^\s()]*$/;

/** How far after its tag the content of a creation is looked for. */
const TAG_REACH = 500;

/**
 * The kind and title of what an answer created, or null for an ordinary answer. It recognises, at
 * any place in the text, everything parseBuilderArtifact does, and also a creation that was cut off
 * or is badly formed. It never rebuilds the content, and reads the text a fixed number of times.
 */
export function readSharedCreation(content: string): SharedCreation | null {
  const whole = parseRecord(content.trim());
  if (!(whole && isCreationRecord(whole)) && !hasCreation(content)) return null;

  const start = content.search(JSON_START);
  const json = start < 0 ? "" : content.slice(start, content.lastIndexOf("}") + 1);
  const parsed = whole ?? parseRecord(json);
  const artifact = parsed && isRecord(parsed.artifact) ? parsed.artifact : parsed;
  const title = typeof artifact?.title === "string" ? artifact.title : looseTitle(content);
  return { type: creationType(artifact, content), title: title?.trim() || null };
}

function hasCreation(content: string): boolean {
  const firstBrace = content.indexOf("{");
  if (firstBrace >= 0 && VERSION_KEY.test(content.slice(firstBrace))) return true;
  if (PAGE_TYPE.test(content) && HTML.test(content)) return true;
  if (hasFileMap(content)) return true;
  return hasTaggedCreation(content);
}

/** The tag before some JSON or a page, or at the start of the answer. Alone in a text, it is a mention. */
function hasTaggedCreation(content: string): boolean {
  if (/^\s*(?:```\w*\s*)?<quill-artifact/i.test(content)) return true;
  for (const { index, 0: tag } of content.matchAll(TAG)) {
    const after = content.slice(index + tag.length, index + tag.length + TAG_REACH);
    if (JSON_START.test(after) || HTML.test(after) || hasTaggedFiles(after)) return true;
  }
  return /<quill-artifact>/i.test(content) && HTML.test(content);
}

/**
 * Files with their code, and not an extract of a package.json or another short JSON: either the
 * chat shows a card for it, or a value is source code (several lines, signs of code, cut off, or
 * badly quoted). Under a "files" key, any file name counts when its value is code.
 */
function hasFileMap(content: string): boolean {
  if (BROKEN_FILE.test(content)) return true;
  let first = -1;
  let hasCode = false;
  const filesKey = content.search(FILES_KEY);
  for (const { index, 0: name, 1: path, 2: colon } of content.matchAll(TEXT_ENTRY)) {
    const isFile = FILE_NAME.test(path);
    const isListed = filesKey >= 0 && index > filesKey && /[./\\]|^(?:docker|make)file$/i.test(path);
    if (!isFile && !isListed) continue;
    const start = index + name.length + colon.length;
    if (isFile && first < 0 && /[/\\]/.test(path)) first = start;
    hasCode ||= isSourceCode(content, start);
    // A name without a folder is a file when it is listed as one, or next to a path.
    if (hasCode && (first >= 0 || filesKey >= 0)) return true;
  }
  if (first < 0) return false;
  // The value itself may be empty: its opening quote is not the one that ends it.
  const rest = content.slice(first);
  return NEXT_FILE.test(rest) || /"[\s}]*$/.test(rest.slice(rest.lastIndexOf('"')));
}

/** Reads the JSON string that starts at `start`, after its opening quote. */
function isSourceCode(content: string, start: number): boolean {
  let end = start;
  while (end < content.length && content[end] !== '"') {
    if (content[end] === "\n" || (content[end] === "\\" && content[end + 1] === "n")) return true;
    end += content[end] === "\\" ? 2 : 1;
  }
  if (end >= content.length) return true;
  if (CODE_SIGN.test(content.slice(start, end))) return true;
  // A word or an escape that touches the quote is still inside the value: `from "react"`.
  return /^(?:[;)]*\\|[\p{L}\p{N}_$@#<]|[./-]+[\p{L}\p{N}_])/u.test(content.slice(end + 1, end + 200));
}

/** The forms accepted for an answer that is only JSON (see parseBuilderArtifact). */
function isCreationRecord(record: Record<string, unknown>): boolean {
  if (record.artifactVersion !== undefined) return true;
  const { files, ...rest } = isRecord(record.artifact) ? record.artifact : record;
  if (isRecord(files)) return isTextMap(files);
  const paths = Object.keys(rest);
  return isTextMap(rest) && paths.every((path) => /[/\\]/.test(path) && FILE_NAME.test(path));
}

function isTextMap(record: Record<string, unknown>): boolean {
  const values = Object.values(record);
  return values.length > 0 && values.every((value) => typeof value === "string");
}

function creationType(artifact: Record<string, unknown> | null, content: string): BuilderArtifactType {
  const type = artifact?.type ?? content.match(/"type"\s*:\s*"(page|react-app|nextjs-bundle|document)"/)?.[1];
  // As in the chat, the files say what a creation is when the declared type does not fit them.
  const payload = artifact && isRecord(artifact.payload) ? artifact.payload : artifact;
  const files = payload && isRecord(payload.files) && isTextMap(payload.files) ? (payload.files as Record<string, string>) : null;
  const isBundle = type === "react-app" || type === "nextjs-bundle";
  const hasOwnContent = payload ? typeof payload.html === "string" || typeof payload.markdown === "string" : /"(?:html|markdown)"\s*:/.test(content);
  if (files && !isBundle && !hasOwnContent) return inferBundleTypeFromFiles(files);
  const fits = isBundle || hasOwnContent || !hasFileMap(content);
  if (typeof type === "string" && TYPES.includes(type) && fits) return type as BuilderArtifactType;
  if (/"(?:src\/)?app\/(?:layout|page)\.tsx"/.test(content)) return "nextjs-bundle";
  if (hasFileMap(content)) return "react-app";
  return HTML.test(content) ? "page" : "document";
}

function looseTitle(content: string): string | null {
  const raw = content.match(/"title"\s*:\s*("(?:[^"\\\n]|\\.){0,300}")/)?.[1];
  if (!raw) return null;
  try {
    return JSON.parse(raw) as string;
  } catch {
    return null;
  }
}

function parseRecord(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
