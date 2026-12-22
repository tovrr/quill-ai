import { inferBundleTypeFromFiles, type BuilderArtifactType } from "@/lib/builder/artifacts";

export type SharedCreation = { type: BuilderArtifactType; title: string | null };

const TAG = /<quill-artifact[^<>]{0,200}>/gi;
const VERSION_KEY = /"artifactVersion"\s*:/i;
const FILE_KEY = /"[^"\n]{1,200}\.(?:tsx?|jsx?|s?css|json|md|html)"\s*:/i;
const TYPES: readonly string[] = ["page", "react-app", "nextjs-bundle", "document"] satisfies BuilderArtifactType[];

/**
 * The kind and title of what an answer created, or null for an ordinary answer. Unlike
 * parseBuilderArtifact it never rebuilds the content, so it also names one that was cut off or is
 * badly formed. A sentence that only mentions the format is an ordinary answer.
 */
export function readSharedCreation(content: string): SharedCreation | null {
  const json = findCreationJson(content);
  if (json === null) return null;

  const parsed = parseRecord(json.replace(/<\/quill-artifact>[^<]*$/i, "").replace(/```\s*$/, ""));
  const artifact = parsed && isRecord(parsed.artifact) ? parsed.artifact : parsed;
  const title = typeof artifact?.title === "string" ? artifact.title : looseTitle(json);
  return { type: creationType(artifact, json), title: title?.trim() || null };
}

/** The text from the start of the creation on. */
function findCreationJson(content: string): string | null {
  for (const match of content.matchAll(TAG)) {
    const rest = withoutFence(content.slice(match.index + match[0].length, match.index + match[0].length + 200));
    if (rest.startsWith("{") || startsLine(content, match.index)) {
      return withoutFence(content.slice(match.index + match[0].length));
    }
  }

  const whole = withoutFence(content);
  if (whole.startsWith("{") && (/"files"\s*:\s*\{/.test(whole) || FILE_KEY.test(whole))) return whole;

  const block = content.match(/(?:^|\n)[ \t]{0,20}\{/);
  if (block?.index === undefined) return null;
  const fromBlock = content.slice(block.index).trimStart();
  return VERSION_KEY.test(fromBlock) || (whole.startsWith("{") && /"type"\s*:\s*"page"/i.test(whole)) ? fromBlock : null;
}

function startsLine(content: string, index: number): boolean {
  const before = content.slice(Math.max(0, index - 20), index);
  return before.slice(before.lastIndexOf("\n") + 1).trim() === "" && (index <= 20 || before.includes("\n"));
}

function withoutFence(text: string): string {
  return text.trimStart().replace(/^```\w{0,20}\s*/, "");
}

function creationType(artifact: Record<string, unknown> | null, json: string): BuilderArtifactType {
  const type = artifact?.type ?? json.match(/"type"\s*:\s*"(page|react-app|nextjs-bundle|document)"/)?.[1];
  if (typeof type === "string" && TYPES.includes(type)) return type as BuilderArtifactType;
  if (artifact && isRecord(artifact.files)) return inferBundleTypeFromFiles(artifact.files as Record<string, string>);
  if (/"(?:src\/)?app\/(?:layout|page)\.tsx"/.test(json)) return "nextjs-bundle";
  return FILE_KEY.test(json) ? "react-app" : "document";
}

function looseTitle(json: string): string | null {
  const raw = json.match(/"title"\s*:\s*("(?:[^"\\\n]|\\.){0,300}")/)?.[1];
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
