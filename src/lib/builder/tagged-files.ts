import type { BuilderArtifact } from "@/lib/builder/artifacts";

/**
 * A Next.js project as the model writes it: a JSON header, then one tag per file with its code as it
 * is. In a JSON string, one missed escape loses the whole project: 3 of 10 could not be read. A new
 * React app is written in JSON: it was always read, and with tags the model used packages the preview
 * lacks. Changes to either are written with tags (project-changes.ts).
 * The chat, the saved answers and the versions keep the JSON envelope for both.
 */
export const NEXT_FILES_RULE = [
  "A nextjs-bundle is not written as one JSON: write a short JSON header, then one <quill-file> tag per file, all inside <quill-artifact>:",
  "<quill-artifact>",
  '{ "artifactVersion": 1, "artifact": { "type": "nextjs-bundle", "title": "...", "payload": {} } }',
  '<quill-file path="package.json">',
  "the full text of the file",
  "</quill-file>",
  '<quill-file path="app/page.tsx">',
  "the full code of the file",
  "</quill-file>",
  "</quill-artifact>",
  "Between the tags, write each file exactly as it is saved on disk: real line breaks, no escaping, no Markdown fence. Write each file once. The header never holds the files.",
].join("\n");

const FILE_OPEN = /^[ \t]*<quill-file\s{1,9}path\s?=\s?(["'])([^"'<>\n]{1,300})\1\s?>/gim;
const FILE_CLOSE = "</quill-file>";
/** What may stand between two files: nothing that could be a piece of one. */
const ONLY_SPACE = /^(?:\s|```\w*)*$/;

/** A name for a new file: no sign that a system refuses, no space around a name, nothing above the project. */
export function isNewPath(path: string): boolean {
  return !/[\u0000-\u001f:*?<>|"]/.test(path) && path.split(/[/\\]/).every((name) => name !== "" && name !== ".." && name === name.trim());
}

export function hasTaggedFiles(content: string): boolean {
  return content.search(FILE_OPEN) >= 0;
}

function fileText(raw: string): string {
  const text = raw.replace(/^[ \t]*\r?\n/, "");
  const fence = /^\s*```[\w-]*\r?\n/.exec(text);
  const end = text.trimEnd();
  return fence && end.endsWith("\n```") ? text.slice(fence[0].length, end.length - 3) : text;
}

/**
 * The header and the files in the body of a finished <quill-artifact>, or null when it has no such
 * file or when one cannot be told apart: a project without one of its files would look finished.
 */
export function splitTaggedFiles(body: string): { header: string; files: Record<string, string> } | null {
  const opens = [...body.matchAll(FILE_OPEN)];
  if (opens.length === 0) return null;
  const files = new Map<string, string>();
  for (const [index, open] of opens.entries()) {
    const next = opens[index + 1]?.index ?? body.length;
    const section = body.slice(open.index + open[0].length, next);
    // The last closing tag of the section: the code itself may name the tag.
    const close = section.lastIndexOf(FILE_CLOSE);
    const path = open[2].trim();
    if (close < 0 || !path || !ONLY_SPACE.test(section.slice(close + FILE_CLOSE.length))) return null;
    // A file written twice is a second thought of the model: its last version counts, as in JSON.
    files.set(path, fileText(section.slice(0, close)));
  }
  return { header: body.slice(0, opens[0].index).trim(), files: Object.fromEntries(files) };
}

/**
 * A project in the format above, to show it to the model, which writes its changes the same way
 * (project-changes.ts). Null for a page or a document, which stay in JSON.
 */
export function toTaggedFiles(artifact: BuilderArtifact): string | null {
  if (artifact.type !== "react-app" && artifact.type !== "nextjs-bundle") return null;
  const { files, ...payload } = artifact.payload;
  const { artifactVersion, type, title, metadata } = artifact;
  const text = [
    "<quill-artifact>",
    JSON.stringify({ artifactVersion, artifact: { type, title, metadata, payload } }),
    ...Object.entries(files).map(([path, code]) => `<quill-file path="${path}">\n${code}${code.endsWith("\n") ? "" : "\n"}${FILE_CLOSE}`),
    "</quill-artifact>",
  ].join("\n");
  // A path or a code that the tags cannot carry.
  const read = splitTaggedFiles(text.slice("<quill-artifact>".length, -"</quill-artifact>".length));
  const isWhole = read && !Object.values(files).some((code) => /<\/quill-artifact>/i.test(code)) && Object.keys(files).every((path) => read.files[path]?.trim() === files[path].trim());
  return isWhole ? text : null;
}
