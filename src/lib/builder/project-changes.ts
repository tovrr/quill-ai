import type { ModelMessage } from "ai";
import { inferEntryFromFiles, parseBuilderArtifact, type BuilderArtifact, type BuilderSessionContext, type BuilderTarget } from "@/lib/builder/artifacts";
import { allowedDeletes, isReplaced } from "@/lib/builder/project-deletes";
import { splitTaggedFiles } from "@/lib/builder/tagged-files";
import { readSharedCreation } from "@/lib/chat/shared-creation";

export type ProjectArtifact = Extract<BuilderArtifact, { type: "react-app" | "nextjs-bundle" }>;

const FILES_FORMAT = [
  '<quill-file path="path/of/the/file.jsx">',
  "the full new code of the file, from its first line to its last",
  "</quill-file>",
];
const PATH_RULE =
  "To change a file, write it under the exact path it has in the current project. Every file you do not write stays exactly as it is. A new file is written the same way.";

/** How a call that improves a project writes its changes: it removes no file. */
export const CHANGES_FORMAT = [
  "Write only the files that change, inside <quill-changes> instead of <quill-artifact>:",
  "<quill-changes>",
  ...FILES_FORMAT,
  "</quill-changes>",
  `${PATH_RULE} Keep every file of the project.`,
].join("\n");

/** For an answer to the user, who may also ask for something else than a change. */
export const PROJECT_CHANGES_RULE = [
  "To change the current project:",
  "Write only the files that change, inside <quill-changes> instead of <quill-artifact>:",
  "<quill-changes>",
  ...FILES_FORMAT,
  '<quill-delete path="path/of/another-file.jsx" />',
  "</quill-changes>",
  `${PATH_RULE} Use <quill-delete> only for a file that the user asks to remove, or that a file you write replaces.`,
  "When a change turns the project into something else, write <quill-title>its new title</quill-title> first, inside <quill-changes>.",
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

/** A file can be called "constructor", which every object has. */
function codeOf(files: Record<string, string>, path: string): string | undefined {
  return Object.hasOwn(files, path) ? files[path] : undefined;
}

function withFiles(base: ProjectArtifact, files: Record<string, string>): ProjectArtifact {
  const { entry } = base.payload;
  const isKept = entry === undefined || files[entry] !== undefined || files[entry.replace(/^\.?\//, "")] !== undefined;
  return { ...base, payload: { ...base.payload, files, entry: isKept ? entry : inferEntryFromFiles(files) } } as ProjectArtifact;
}

/** What the user asked, or null for a call that only improves the project: it removes no file. */
type Request = string | null;

const TITLE = /^\s*<quill-title>([^<>\n]{1,200})<\/quill-title>/i;

/** `base` with the changes of an answer, or null when one of them cannot be read: half a change breaks the project. */
function applyChanges(text: string, base: ProjectArtifact, request: Request): ProjectArtifact | null {
  const start = text.search(CHANGES_OPEN);
  const end = [...text.matchAll(CHANGES_CLOSE)].at(-1)?.index ?? -1;
  // Without its end, the block may lack files.
  if (start < 0 || end < start) return null;
  if (OUTSIDE.test(text.slice(0, start)) || OUTSIDE.test(text.slice(end))) return null;
  const block = text.slice(start + "<quill-changes>".length, end);
  const title = TITLE.exec(block)?.[1].trim();
  const body = block.replace(TITLE, "").replace(NEXT_BLOCK, "$1").trim();
  const deleted: string[] = [];
  const outside = body.replace(DELETES, (_all, before: string, tags: string) => {
    for (const [, path] of tags.matchAll(DELETED_PATH)) deleted.push(knownPath(path.trim(), base));
    return before;
  });
  const written = splitTaggedFiles(outside.trim());
  if (!written && (outside.trim() || deleted.length === 0)) return null;
  if (written?.header) return null;

  const files = { ...base.payload.files };
  const rewritten = new Set<string>();
  for (const [name, code] of Object.entries(written?.files ?? {})) {
    const path = knownPath(name, base);
    const current = codeOf(base.payload.files, path);
    if (current === undefined ? !isNewPath(path) : isBlank(code) && !isBlank(current)) return null;
    files[path] = code;
    rewritten.add(path);
  }
  // A file written again in the same answer is not removed.
  const asked = deleted.filter((path) => !rewritten.has(path));
  // Both files would stay, and two files for one page break the build: the project was better before.
  if (request === null && asked.some((path) => isReplaced(path, base.payload.files, files))) return null;
  for (const path of request === null ? [] : allowedDeletes(asked, base.payload.files, files, request)) delete files[path];
  return Object.keys(files).length > 0 ? readable(withFiles(request !== null && title ? { ...base, title } : base, files)) : null;
}

/** The project, when it can be read again once saved: the next change starts from it. */
function readable(project: ProjectArtifact): ProjectArtifact | null {
  const saved = parseBuilderArtifact(`<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: project })}\n</quill-artifact>`);
  const files = isProject(saved) ? Object.entries(saved.payload.files) : [];
  const isSame = files.length === Object.keys(project.payload.files).length && files.every(([path, code]) => project.payload.files[path] === code);
  return isSame ? project : null;
}

/** "/src/App.jsx" and "./src/App.jsx" are the "src/App.jsx" of the project, and a new file is named the same way. */
function knownPath(path: string, base: ProjectArtifact): string {
  const plain = (name: string) => name.replace(/^(?:\.?\/)+/, "");
  return Object.keys(base.payload.files).find((name) => plain(name) === plain(path)) ?? plain(path);
}

/** A name for a new file: no sign that a system refuses, no space around a name, nothing above the project. */
function isNewPath(path: string): boolean {
  return !/[\u0000-\u001f:*?<>|"]/.test(path) && path.split(/[/\\]/).every((name) => name !== "" && name !== ".." && name === name.trim());
}

/** A whole answer where changes were expected: the files it does not name stay, as nothing asks to remove them. */
function mergeProject(answer: ProjectArtifact, base: ProjectArtifact): ProjectArtifact | null {
  const files = { ...base.payload.files };
  for (const [name, code] of Object.entries(answer.payload.files)) {
    const path = knownPath(name, base);
    if (!isBlank(code) || isBlank(codeOf(files, path))) files[path] = code;
  }
  const entry = answer.payload.entry ?? base.payload.entry;
  const { title = base.title, metadata = base.metadata } = answer;
  return readable(withFiles({ ...answer, title, metadata, payload: { ...base.payload, ...answer.payload, entry } } as ProjectArtifact, files));
}

/**
 * A whole `base` written again with tags. The parser takes no name such as "public/_redirects" there,
 * which the project may have.
 */
function readWholeAsChanges(text: string, base: ProjectArtifact, request: Request): ProjectArtifact | null {
  const body = /<quill-artifact>([\s\S]*)<\/quill-artifact>/i.exec(text)?.[1];
  const header = body && splitTaggedFiles(body)?.header;
  if (!body || !header?.includes(`"${base.type}"`) || text.search(NEW_PROJECT) >= 0) return null;
  return applyChanges(`<quill-changes>${body.slice(body.indexOf(header) + header.length)}</quill-changes>`, base, request);
}

/**
 * The creation in an answer: changes to `base`, the project the model was given, or a whole creation.
 * A file of `base` goes away only with a delete tag that `allowedDeletes` accepts, with the tag of a
 * new project, or with a creation of another kind.
 */
export function readCreation(text: string, base: ProjectArtifact | null, request: Request): BuilderArtifact | null {
  if (hasChanges(text)) return base && applyChanges(text, base, request);
  const artifact = parseBuilderArtifact(text);
  if (!artifact && base) return readWholeAsChanges(text, base, request);
  if (!base || !isProject(artifact) || artifact.type !== base.type) return artifact;
  const isNew = request !== null && text.slice(0, text.search(ARTIFACT_OPEN)).search(NEW_PROJECT) >= 0;
  return isNew ? artifact : mergeProject(artifact, base);
}

/** An improved `current`, from a call that was asked for changes only: never another creation in its place. */
export function readImprovement(text: string, current: ProjectArtifact): ProjectArtifact | null {
  const improved = readCreation(text, current, null);
  return isProject(improved) && improved.type === current.type ? improved : null;
}

const CODE = /```|<quill-(?:artifact|file)/i;

/** A creation the builder saved: its JSON can be read as it is. Another one may lack files. */
function readSaved(text: string): BuilderArtifact | null {
  const json = /<quill-artifact>([\s\S]*)<\/quill-artifact>/i.exec(text)?.[1];
  if (!json) return null;
  let raw: { artifact?: { payload?: { files?: object } } } | null;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const creation = parseBuilderArtifact(text);
  const isWhole = !isProject(creation) || Object.keys(raw?.artifact?.payload?.files ?? {}).length === Object.keys(creation.payload.files).length;
  return isWhole ? creation : null;
}

/**
 * The project that the message asks to change, from the messages before they are put in the format
 * for the model. Null when the chat leaves a doubt; the model then writes a whole creation, as for a
 * first one. It never looks behind the last creation: an older version would come back unnoticed.
 */
export function currentProject(
  messages: readonly ModelMessage[],
  { open, target = "auto" }: { open?: BuilderSessionContext; target?: BuilderTarget } = {},
): ProjectArtifact | null {
  let last: ProjectArtifact | null = null;
  for (const { role, content } of [...messages].reverse()) {
    if (role !== "assistant" && role !== "user") continue;
    const text = typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("\n\n");
    const isCreation = role === "assistant" && (/<quill-artifact/i.test(text) || readSharedCreation(text) !== null);
    if (!last) {
      if (isCreation) {
        const saved = readSaved(text);
        if (!isProject(saved)) return null;
        last = saved;
      } else if (CODE.test(text)) {
        // Code given after the project, by the user or in an answer: it may be a newer version of a file.
        return null;
      }
    } else if (isCreation) {
      // Two projects in the chat: the message may be about the first one.
      const older = readSaved(text);
      if (older?.type !== last.type || !isSameTitle(older.title, last.title)) return null;
    }
  }
  // The user looks at another creation or at none, or asks for another kind.
  if (!last || (target !== "auto" && target !== last.type)) return null;
  if (open && open.lastArtifactType !== last.type) return null;
  return isSameTitle(open?.lastArtifactTitle, last.title) ? last : null;
}

/** An unknown title says nothing. */
function isSameTitle(one: string | undefined, other: string | undefined): boolean {
  return !one?.trim() || !other?.trim() || one.trim() === other.trim();
}
