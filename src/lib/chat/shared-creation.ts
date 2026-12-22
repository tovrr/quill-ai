import { inferBundleTypeFromFiles, type BuilderArtifactType } from "@/lib/builder/artifacts";

export type SharedCreation = { type: BuilderArtifactType; title: string | null };

const TAG = /<quill-artifact[^<>]{0,200}>/gi;
const HTML = /"html"\s*:|<html|<!doctype html/i;
const VERSION_KEY = /"artifactVersion"\s*:/i;
const PAGE_TYPE = /"type"\s*:\s*"page"/i;
const FILES_KEY = /"files"\s*:\s*\{\s*"/i;
const FILE_ENTRY = /"([^"\n]+\.(?:tsx?|jsx?|s?css|json|md|html))"\s*:\s*"/gi;
const JSON_START = /\{\s*"/;
const TYPES: readonly string[] = ["page", "react-app", "nextjs-bundle", "document"] satisfies BuilderArtifactType[];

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
  if (firstBrace >= 0) {
    if (VERSION_KEY.test(content.slice(firstBrace))) return true;
    if (FILES_KEY.test(content)) return true;
  }
  if (PAGE_TYPE.test(content) && HTML.test(content)) return true;
  if (hasFileEntry(content)) return true;
  return hasTaggedCreation(content);
}

/** The tag before some JSON or a page, or at the start of the answer. Alone in a text, it is a mention. */
function hasTaggedCreation(content: string): boolean {
  if (/^\s*(?:```\w*\s*)?<quill-artifact/i.test(content)) return true;
  for (const { index, 0: tag } of content.matchAll(TAG)) {
    const after = content.slice(index + tag.length, index + tag.length + TAG_REACH);
    if (JSON_START.test(after) || HTML.test(after)) return true;
  }
  return /<quill-artifact>/i.test(content) && HTML.test(content);
}

function hasFileEntry(content: string): boolean {
  for (const [, path] of content.matchAll(FILE_ENTRY)) {
    if (/[/\\]/.test(path)) return true;
  }
  return false;
}

/** The forms accepted for an answer that is only JSON (see parseBuilderArtifact). */
function isCreationRecord(record: Record<string, unknown>): boolean {
  if (isRecord(record.files) || isRecord(record.artifact) || record.artifactVersion !== undefined) return true;
  const paths = Object.keys(record);
  return paths.length > 0 && paths.every((path) => /[/\\]/.test(path) && /\.(?:tsx?|jsx?|s?css|json|md|html)$/i.test(path));
}

function creationType(artifact: Record<string, unknown> | null, content: string): BuilderArtifactType {
  const type = artifact?.type ?? content.match(/"type"\s*:\s*"(page|react-app|nextjs-bundle|document)"/)?.[1];
  if (typeof type === "string" && TYPES.includes(type)) return type as BuilderArtifactType;
  if (artifact && isRecord(artifact.files)) return inferBundleTypeFromFiles(artifact.files as Record<string, string>);
  if (/"(?:src\/)?app\/(?:layout|page)\.tsx"/.test(content)) return "nextjs-bundle";
  if (FILES_KEY.test(content) || hasFileEntry(content)) return "react-app";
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
