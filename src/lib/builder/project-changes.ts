import type { ModelMessage } from "ai";
import { FILE_PATH, inferEntryFromFiles, parseBuilderArtifact, type BuilderArtifact } from "@/lib/builder/artifacts";
import { splitTaggedFiles } from "@/lib/builder/tagged-files";

export type ProjectArtifact = Extract<BuilderArtifact, { type: "react-app" | "nextjs-bundle" }>;

/** How the model writes changes to a project: the files that change, and the others stay as they are. */
export const CHANGES_FORMAT = [
  "Write only the files that change, inside <quill-changes> instead of <quill-artifact>:",
  "<quill-changes>",
  '<quill-file path="path/of/the/file.jsx">',
  "the full new code of the file, from its first line to its last",
  "</quill-file>",
  '<quill-delete path="path/of/another-file.jsx" />',
  "</quill-changes>",
  "To change a file, write it under the exact path it has in the current project. Every file you do not write stays exactly as it is. A new file is written the same way. Use <quill-delete> only for a file that nothing uses any more.",
].join("\n");

/** For an answer to the user, who may also ask for something else than a change. */
export const PROJECT_CHANGES_RULE = [
  "To change the current project:",
  CHANGES_FORMAT,
  "Only when the user asks for a different project instead of the current one, write <quill-new-project /> and then a whole <quill-artifact>. For a page or a document, write a whole <quill-artifact>.",
].join("\n");

const CHANGES_OPEN = /<quill-changes>/i;
const CHANGES_CLOSE = /<\/quill-changes>/gi;
const ARTIFACT_OPEN = /<quill-artifact>/i;
const NEW_PROJECT = /<quill-new-project\b[^<>\n]{0,20}>?(?:\s?<\/quill-new-project>)?/gi;
/** Two blocks of changes, one after the other, are one. */
const NEXT_BLOCK = /(<\/quill-file>|<quill-delete [^<>\n]{1,320}>)\s*<\/quill-changes>\s*<quill-changes>/gi;
/** A file or a project beside the changes: part of the answer would be left out. */
const OUTSIDE = /<quill-(?:file|delete)\s|<quill-artifact>/i;
/** The files to remove, after a file or before the first one: the code of a file may name the tag. */
const DELETES = /(<\/quill-file>|^)((?:\s*<quill-delete [^<>\n]{1,320}>(?:<\/quill-delete>)?)+)/gi;
const DELETED_PATH = /<quill-delete\s{1,9}path\s?=\s?["']([^"'<>\n]{1,300})["']/gi;

export function isProject(artifact: BuilderArtifact | null): artifact is ProjectArtifact {
  return artifact?.type === "react-app" || artifact?.type === "nextjs-bundle";
}

/** An answer that starts a block of changes; the code of a whole project may name the tag. */
export function hasChanges(text: string): boolean {
  const changes = text.search(CHANGES_OPEN);
  const artifact = text.search(ARTIFACT_OPEN);
  return changes >= 0 && (artifact < 0 || changes < artifact);
}

/** A text for the user, without the tag that announces another project. */
export function withoutNewProjectTag(text: string): string {
  return text.replace(NEW_PROJECT, "");
}

function isBlank(code: string | undefined): boolean {
  return !code?.trim();
}

function withFiles(base: ProjectArtifact, files: Record<string, string>): ProjectArtifact {
  const { entry } = base.payload;
  const isKept = entry === undefined || files[entry] !== undefined || files[entry.replace(/^\.?\//, "")] !== undefined;
  return { ...base, payload: { ...base.payload, files, entry: isKept ? entry : inferEntryFromFiles(files) } } as ProjectArtifact;
}

/** `base` with the changes of an answer, or null when one of them cannot be read: half a change breaks the project. */
function applyChanges(text: string, base: ProjectArtifact): ProjectArtifact | null {
  const start = text.search(CHANGES_OPEN);
  const end = [...text.matchAll(CHANGES_CLOSE)].at(-1)?.index ?? -1;
  // Without its end, the block may lack files.
  if (start < 0 || end < start) return null;
  if (OUTSIDE.test(text.slice(0, start)) || OUTSIDE.test(text.slice(end))) return null;
  const body = text.slice(start + "<quill-changes>".length, end).replace(NEXT_BLOCK, "$1").trim();
  const deleted: string[] = [];
  const outside = body.replace(DELETES, (_all, before: string, tags: string) => {
    for (const [, path] of tags.matchAll(DELETED_PATH)) deleted.push(knownPath(path.trim(), base));
    return before;
  });
  const written = splitTaggedFiles(outside.trim());
  if (!written && (outside.trim() || deleted.length === 0)) return null;
  if (written?.header) return null;

  const files = { ...base.payload.files };
  for (const path of deleted) delete files[path];
  for (const [name, code] of Object.entries(written?.files ?? {})) {
    const path = knownPath(name, base);
    const current = base.payload.files[path];
    if (current === undefined ? !isNewPath(path) : isBlank(code) && !isBlank(current)) return null;
    files[path] = code;
  }
  return Object.keys(files).length > 0 ? withFiles(base, files) : null;
}

/** "/src/App.jsx" and "./src/App.jsx" are the "src/App.jsx" of the project, and a new file is named the same way. */
function knownPath(path: string, base: ProjectArtifact): string {
  const plain = (name: string) => name.replace(/^(?:\.?\/)+/, "");
  return Object.keys(base.payload.files).find((name) => plain(name) === plain(path)) ?? plain(path);
}

/** A name a project can hold and read again: no space, and nothing above its folder. */
function isNewPath(path: string): boolean {
  return FILE_PATH.test(path) && !path.split(/[/\\]/).includes("..");
}

/** A whole answer where changes were expected: the files it does not name stay, as nothing asks to remove them. */
function mergeProject(answer: ProjectArtifact, base: ProjectArtifact): ProjectArtifact {
  const files = { ...base.payload.files };
  for (const [name, code] of Object.entries(answer.payload.files)) {
    const path = knownPath(name, base);
    if (!isBlank(code) || isBlank(files[path])) files[path] = code;
  }
  const entry = answer.payload.entry ?? base.payload.entry;
  return withFiles({ ...answer, payload: { ...base.payload, ...answer.payload, entry } } as ProjectArtifact, files);
}

/**
 * The creation in an answer: changes to `base`, the project the model was given, or a whole creation.
 * A file of `base` goes away only when the answer says so: with a delete tag, with the tag of a new
 * project, or with a creation of another kind.
 */
export function readCreation(text: string, base: ProjectArtifact | null, mayBeNew = true): BuilderArtifact | null {
  if (hasChanges(text)) return base && applyChanges(text, base);
  const artifact = parseBuilderArtifact(text);
  if (!base || !isProject(artifact) || artifact.type !== base.type) return artifact;
  const isNew = mayBeNew && text.slice(0, text.search(ARTIFACT_OPEN)).search(NEW_PROJECT) >= 0;
  return isNew ? artifact : mergeProject(artifact, base);
}

/** An improved `current`, from a call that was asked for changes only: never another creation in its place. */
export function readImprovement(text: string, current: ProjectArtifact): ProjectArtifact | null {
  const improved = readCreation(text, current, false);
  return isProject(improved) && improved.type === current.type ? improved : null;
}

/** The project the chat works on, as the model sees it: null when the last creation is a page or a document. */
export function currentProject(messages: readonly ModelMessage[]): ProjectArtifact | null {
  for (const { role, content } of [...messages].reverse()) {
    if (role !== "assistant") continue;
    const texts = typeof content === "string" ? [content] : content.map((part) => (part.type === "text" ? part.text : ""));
    const text = texts.find((part) => /<quill-artifact>/i.test(part));
    const artifact = text ? parseBuilderArtifact(text) : null;
    if (artifact) return isProject(artifact) ? artifact : null;
  }
  return null;
}
