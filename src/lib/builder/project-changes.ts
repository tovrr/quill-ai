import type { ModelMessage } from "ai";
import { inferEntryFromFiles, parseBuilderArtifact, type BuilderArtifact } from "@/lib/builder/artifacts";
import { splitTaggedFiles } from "@/lib/builder/tagged-files";

export type ProjectArtifact = Extract<BuilderArtifact, { type: "react-app" | "nextjs-bundle" }>;

/** How the model changes a project it was given: it writes the files that change, and the others stay as they are. */
export const PROJECT_CHANGES_RULE = [
  "To change the current project, write only the files that change, inside <quill-changes> instead of <quill-artifact>:",
  "<quill-changes>",
  '<quill-file path="path/of/the/file.jsx">',
  "the full new code of the file, from its first line to its last",
  "</quill-file>",
  '<quill-delete path="path/of/another-file.jsx" />',
  "</quill-changes>",
  "To change a file, write it under the exact path it has in the current project. Every file you do not write stays exactly as it is. A new file is written the same way. Use <quill-delete> only for a file that nothing uses any more.",
  "Write a whole <quill-artifact> only when the user asks for a different project, or for another kind of artifact.",
].join("\n");

const CHANGES = /<quill-changes>/i;
/** The files to remove, after a file or before the first one: the code of a file may name the tag. */
const DELETES = /(<\/quill-file>|^)((?:\s*<quill-delete [^<>\n]{1,320}>(?:<\/quill-delete>)?)+)/gi;
const DELETED_PATH = /<quill-delete\s{1,9}path\s?=\s?["']([^"'<>\n]{1,300})["']/gi;

export function isProject(artifact: BuilderArtifact | null): artifact is ProjectArtifact {
  return artifact?.type === "react-app" || artifact?.type === "nextjs-bundle";
}

export function hasChanges(text: string): boolean {
  return CHANGES.test(text);
}

function withFiles(base: ProjectArtifact, files: Record<string, string>): ProjectArtifact {
  const { entry } = base.payload;
  const isKept = entry === undefined || files[entry] !== undefined || files[entry.replace(/^\.?\//, "")] !== undefined;
  return { ...base, payload: { ...base.payload, files, entry: isKept ? entry : inferEntryFromFiles(files) } } as ProjectArtifact;
}

/** `base` with the changes of an answer, or null when one of them cannot be read: half a change breaks the project. */
function applyChanges(text: string, base: ProjectArtifact): ProjectArtifact | null {
  const open = CHANGES.exec(text);
  if (!open) return null;
  const rest = text.slice(open.index + open[0].length);
  const end = rest.search(/<\/quill-changes>/i);
  const body = (end < 0 ? rest : rest.slice(0, end)).trim();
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
  for (const [path, code] of Object.entries(written?.files ?? {})) files[knownPath(path, base)] = code;
  return Object.keys(files).length > 0 ? withFiles(base, files) : null;
}

/** "/src/App.jsx" and "./src/App.jsx" are the "src/App.jsx" of the project, and a new file is named the same way. */
function knownPath(path: string, base: ProjectArtifact): string {
  const plain = (name: string) => name.replace(/^(?:\.?\/)+/, "");
  return Object.keys(base.payload.files).find((name) => plain(name) === plain(path)) ?? plain(path);
}

/** The creation in an answer: a whole one, or the changes to the project the model was given. */
export function readCreation(text: string, base: ProjectArtifact | null): BuilderArtifact | null {
  if (hasChanges(text)) return base && applyChanges(text, base);
  const artifact = parseBuilderArtifact(text);
  if (!base || !isProject(artifact) || artifact.type !== base.type) return artifact;
  // Only files of the current project, and not all of them: the model left the others out.
  const paths = Object.keys(artifact.payload.files);
  const isPart = paths.length < Object.keys(base.payload.files).length && paths.every((path) => path in base.payload.files);
  return isPart ? withFiles(base, { ...base.payload.files, ...artifact.payload.files }) : artifact;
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
