import { pageHasOwnStyles, usesTailwind } from "@/lib/builder/page-styles";
import { hasTaggedFiles, isNewPath, splitTaggedFiles } from "@/lib/builder/tagged-files";
export type BuilderArtifactType = "page" | "react-app" | "nextjs-bundle" | "document";
export type BuilderTarget = "auto" | "page" | "react-app" | "nextjs-bundle";

export type BuilderLocks = {
  layout: boolean;
  colors: boolean;
  sectionOrder: boolean;
  copy: boolean;
};

export const DEFAULT_BUILDER_LOCKS: BuilderLocks = {
  layout: false,
  colors: false,
  sectionOrder: false,
  copy: false,
};

export type BuilderSessionContext = {
  lastArtifactType?: BuilderArtifactType;
  lastArtifactTitle?: string;
  recentRefinements?: string[];
};

type BuilderArtifactBase = {
  artifactVersion: 1;
  type: BuilderArtifactType;
  title?: string;
  metadata?: Record<string, unknown>;
};

export type PageArtifact = BuilderArtifactBase & {
  type: "page";
  payload: {
    html: string;
  };
};

export type DocumentArtifact = BuilderArtifactBase & {
  type: "document";
  payload: {
    markdown: string;
  };
};

export type FileBundleArtifact = BuilderArtifactBase & {
  type: "react-app" | "nextjs-bundle";
  payload: {
    files: Record<string, string>;
    entry?: string;
    dependencies?: string[];
  };
};

export type BuilderArtifact = PageArtifact | DocumentArtifact | FileBundleArtifact;

export type BundleReadiness = {
  inferredType: "react-app" | "nextjs-bundle";
  errors: string[];
  warnings: string[];
};

export type ArtifactQuality = {
  score: number;
  issues: string[];
  recommendations: string[];
};

function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function hasRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!hasRecord(value) || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

/** The fields of a file written as an object, `{ "content": "..." }`. */
const FILE_TEXT_KEYS = ["content", "contents", "code"];
const FILE_INFO_KEYS = [...FILE_TEXT_KEYS, "type", "language", "path", "name", "encoding"];

/** The text of a file, or null when the model gave something that is not one. */
function fileText(path: string, value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!hasRecord(value)) return null;
  const textKey = FILE_TEXT_KEYS.find((key) => value[key] !== undefined);
  // package.json and tsconfig.json often come as the object itself.
  if (/\.json$/i.test(path.trim())) return textKey && wrapsJson(path, value, textKey) ? fileText(path, value[textKey]) : JSON.stringify(value, null, 2);
  if (textKey && Object.keys(value).every((key) => FILE_INFO_KEYS.includes(key))) return fileText(path, value[textKey]);
  return null;
}

/** A data file may have a "name" and a "content" of its own: only a sure wrapper is taken off. */
function wrapsJson(path: string, value: Record<string, unknown>, textKey: string): boolean {
  if (value.path === path || value.name === path) return true;
  const inner = value[textKey];
  if (!hasRecord(typeof inner === "string" ? safeJsonParse(inner) : inner)) return false;
  const fileName = path.trim().split(/[\\/]/).at(-1)!;
  // These two have no text field of their own.
  if (/^(?:package|[jt]sconfig(?:\.[\w-]+)?)\.json$/i.test(fileName)) return true;
  return Object.entries(value).every(
    ([key, entry]) =>
      key === textKey ||
      ["path", "language", "encoding"].includes(key) ||
      (key === "name" && entry === fileName) ||
      (key === "type" && typeof entry === "string" && /^(?:json|file|text|application\/json)$/i.test(entry)),
  );
}

/** All the files as text, or null: a project without one of its files must not look finished. */
function filesAsText(files: Record<string, unknown>): Record<string, string> | null {
  const entries = Array.isArray(files)
    ? files.map((file: unknown) => (hasRecord(file) ? [file.path ?? file.name, file] : [null, null]))
    : Object.entries(files);
  const result: Record<string, string> = {};
  for (const [path, value] of entries) {
    const text = typeof path === "string" && path.trim() ? fileText(path, value) : null;
    if (text === null) return null;
    result[path as string] = text;
  }
  return result;
}

/** The same candidate, with the files the model wrote as objects or as a list turned into text. */
function withTextFiles(candidate: unknown): unknown {
  if (!hasRecord(candidate)) return candidate;
  if (hasRecord(candidate.payload) && hasRecord(candidate.payload.files)) {
    const files = filesAsText(candidate.payload.files);
    return files ? { ...candidate, payload: { ...candidate.payload, files } } : candidate;
  }
  if (!hasRecord(candidate.files)) return candidate;
  const files = filesAsText(candidate.files);
  return files ? { ...candidate, files } : candidate;
}

export function inferEntryFromFiles(files: Record<string, string>): string | undefined {
  const candidates = [
    "src/main.ts",
    "src/main.js",
    "src/main.tsx",
    "src/main.jsx",
    "src/index.ts",
    "src/index.js",
    "src/index.tsx",
    "src/index.jsx",
    "main.ts",
    "main.js",
    "main.tsx",
    "main.jsx",
    "index.ts",
    "index.js",
    "index.tsx",
    "index.jsx",
    "App.ts",
    "App.js",
    "App.tsx",
    "App.jsx",
  ];

  for (const path of candidates) {
    if (files[path]) return path;
  }

  return Object.keys(files).find((key) => /\.(tsx|ts|jsx|js)$/i.test(key));
}

function hasNextAppRouterFiles(files: Record<string, string>): boolean {
  const hasRootAppRouter = Boolean(files["app/layout.tsx"] && files["app/page.tsx"]);
  const hasSrcAppRouter = Boolean(files["src/app/layout.tsx"] && files["src/app/page.tsx"]);
  return hasRootAppRouter || hasSrcAppRouter;
}

function packageJsonLooksNextJs(pkgSource: string | undefined): boolean {
  if (!pkgSource) return false;
  const parsed = safeJsonParse(pkgSource);
  if (!hasRecord(parsed)) return false;

  const deps = hasRecord(parsed.dependencies) ? parsed.dependencies : {};
  const devDeps = hasRecord(parsed.devDependencies) ? parsed.devDependencies : {};
  const hasNextDep = typeof deps.next === "string" || typeof devDeps.next === "string";
  return hasNextDep;
}

export function inferBundleTypeFromFiles(files: Record<string, string>): "react-app" | "nextjs-bundle" {
  if (hasNextAppRouterFiles(files)) return "nextjs-bundle";
  if (files["next.config.ts"] || files["next.config.js"] || files["next.config.mjs"]) return "nextjs-bundle";
  if (packageJsonLooksNextJs(files["package.json"])) return "nextjs-bundle";
  return "react-app";
}

const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".d.ts"];

/** Relative imports of a project that point at no file of it. */
export function missingImports(files: Record<string, string>): { file: string; spec: string; target: string }[] {
  const missing: { file: string; spec: string; target: string }[] = [];
  for (const [file, code] of Object.entries(files)) {
    if (!/\.[jt]sx?$/.test(file) || typeof code !== "string") continue;
    for (const [, spec] of code.matchAll(/^(?:import (?:[^"'\n]{0,500} from )?|export [^"'\n]{0,500} from |\} from )["'](\.\.?\/[^"'\n?#]{1,300})["']/gm)) {
      const parts = file.split("/").slice(0, -1);
      for (const part of spec.split("/")) {
        if (part === "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
      }
      const target = parts.join("/");
      const stem = target.replace(/\.[cm]?jsx?$/, "");
      const isThere = Object.hasOwn(files, target) || [target, stem, `${target}/index`].some((path) => MODULE_EXTENSIONS.some((ext) => Object.hasOwn(files, path + ext)));
      if (!isThere) missing.push({ file, spec, target });
    }
  }
  return missing;
}

export function analyzeBundleReadiness(
  type: "react-app" | "nextjs-bundle",
  files: Record<string, string>,
  entry?: string,
): BundleReadiness {
  const errors: string[] = [];
  const warnings: string[] = [];
  const inferredType = inferBundleTypeFromFiles(files);

  if (inferredType !== type) {
    warnings.push(`Bundle looks like ${inferredType} but artifact type is ${type}.`);
  }

  if (type === "react-app") {
    const resolvedEntry = entry ?? inferEntryFromFiles(files);
    if (!resolvedEntry) {
      errors.push("Missing React entry file (expected src/main.tsx, src/index.tsx, or App.tsx). ");
    }
    if (!files["index.html"]) {
      warnings.push("Missing index.html; runtime preview may still work, but export quality is lower.");
    }
    return { inferredType, errors, warnings };
  }

  const pkgSource = files["package.json"];
  if (!pkgSource) {
    errors.push("Missing package.json.");
  }

  if (!hasNextAppRouterFiles(files)) {
    errors.push("Missing App Router core files (app/layout.tsx + app/page.tsx, or src/app equivalents).");
  }

  if (!files["tsconfig.json"]) {
    warnings.push("Missing tsconfig.json.");
  }

  if (!files["next.config.ts"] && !files["next.config.js"] && !files["next.config.mjs"]) {
    warnings.push("Missing next.config file.");
  }

  if (!files["app/globals.css"] && !files["src/app/globals.css"]) {
    warnings.push("Missing app/globals.css (or src/app/globals.css).");
  }

  if (pkgSource) {
    const parsed = safeJsonParse(pkgSource);
    if (!hasRecord(parsed)) {
      errors.push("package.json is not valid JSON.");
    } else {
      const deps = hasRecord(parsed.dependencies) ? parsed.dependencies : {};
      const devDeps = hasRecord(parsed.devDependencies) ? parsed.devDependencies : {};
      if (typeof deps.next !== "string" && typeof devDeps.next !== "string") {
        errors.push("package.json missing Next.js dependency (next).");
      }
      if (typeof deps.react !== "string" && typeof devDeps.react !== "string") {
        errors.push("package.json missing react dependency.");
      }
      if (typeof deps["react-dom"] !== "string" && typeof devDeps["react-dom"] !== "string") {
        errors.push("package.json missing react-dom dependency.");
      }
    }
  }

  return { inferredType, errors, warnings };
}

function looksLikeFilePath(key: string): boolean {
  if (!key) return false;
  return /\.(tsx|ts|jsx|js|css|scss|json|md|html)$/i.test(key) && (key.includes("/") || key.includes("\\"));
}

function decodeJsonStringValue(rawValue: string): string {
  try {
    return JSON.parse(`"${rawValue}"`) as string;
  } catch {
    return rawValue.replace(/\\(?:u([0-9a-f]{4})|([\s\S]))/gi, (escape, code?: string, char?: string) => {
      if (code) return String.fromCharCode(parseInt(code, 16));
      if (char === "n") return "\n";
      if (char === "t") return "\t";
      if (char === "r") return "\r";
      return /["'`$\\/]/.test(char ?? "") ? (char ?? "") : escape;
    });
  }
}

function coerceLooseToArtifact(candidate: unknown): BuilderArtifact | null {
  if (!hasRecord(candidate)) return null;

  // Shape: { type: "page" | <unknown>, title?, payload: { files: { ... } } }: the files are the truth.
  if (hasRecord(candidate.payload) && isStringRecord(candidate.payload.files)) {
    return coerceLooseToArtifact({ title: candidate.title, ...candidate.payload });
  }

  // Shape: { files: { ... }, entry?: ... }
  if (isStringRecord(candidate.files)) {
    const files = candidate.files;
    if (Object.keys(files).length === 0) return null;
    const inferredType = inferBundleTypeFromFiles(files);
    const entry = typeof candidate.entry === "string" ? candidate.entry : inferEntryFromFiles(files);

    return {
      artifactVersion: 1,
      type: inferredType,
      title: typeof candidate.title === "string" ? candidate.title : inferredType === "nextjs-bundle" ? "Next.js Bundle" : "React App",
      payload: {
        files,
        entry: inferredType === "react-app" ? entry : undefined,
      },
    };
  }

  // Shape: { "src/...tsx": "...", ... }
  const keys = Object.keys(candidate);
  if (keys.length > 0 && keys.every((key) => looksLikeFilePath(key)) && Object.values(candidate).every((v) => typeof v === "string")) {
    const files = candidate as Record<string, string>;
    const inferredType = inferBundleTypeFromFiles(files);
    return {
      artifactVersion: 1,
      type: inferredType,
      title: inferredType === "nextjs-bundle" ? "Next.js Bundle" : "React App",
      payload: {
        files,
        entry: inferredType === "react-app" ? inferEntryFromFiles(files) : undefined,
      },
    };
  }

  return null;
}

const FILE_KEY = String.raw`"([^"\n\r]+\.(?:tsx|ts|jsx|js|mjs|cjs|css|scss|json|md|html|svg))"\s*:`;

/** A project's file map ("files", or a quoted path followed by code), even inside broken JSON. */
function looksLikeFileMap(content: string): boolean {
  return (
    /"type"\s*:\s*"(?:react-app|nextjs-bundle)"/i.test(content) ||
    /"files"\s*:\s*[[{]/i.test(content) ||
    new RegExp(`${FILE_KEY}\\s*"`, "i").test(content)
  );
}

function isEscaped(text: string, at: number): boolean {
  let slashes = 0;
  while (text[at - 1 - slashes] === "\\") slashes += 1;
  return slashes % 2 === 1;
}

const FILE_PATH = /^[^\s:*?<>|]*(?:\.[\w-]+|(?:^|[/\\])(?:Dockerfile|Makefile|Procfile|LICENSE|README))$/i;

/** How many braces are open at the end of `text`, those in its strings left out. */
function openBraces(text: string): number {
  const marks = text.slice(Math.max(0, text.indexOf("{"))).match(/"(?:\\[\s\S]|[^"\\])*"|[{}]/g) ?? [];
  return marks.reduce((depth, mark) => depth + (mark === "{" ? 1 : mark === "}" ? -1 : 0), 0);
}

/** What follows the JSON whose last `depth` braces close after `start`, or null when it is cut. */
function textAfterJson(source: string, start: number, depth: number): string | null {
  let open = depth;
  let inString = false;
  for (let at = start; at < source.length; at += 1) {
    const char = source[at];
    if (inString && char === "\\") at += 1;
    else if (char === '"') inString = !inString;
    else if (!inString && char === "{") open += 1;
    else if (!inString && char === "}") {
      open -= 1;
      if (open === 0) return source.slice(at + 1);
    }
  }
  return inString ? null : "";
}

/**
 * Last resort for a file map in broken JSON. All the files or nothing: a project shown without one
 * of its files looks finished, and nothing would then repair it. So each quote that could end a
 * file must have one possible reading, whatever the names of the files and of the other fields.
 */
function salvageFileMapFromRawText(content: string): BuilderArtifact | null {
  const tagged = extractTaggedArtifactJson(content);
  const source = tagged ?? content;
  const files: Record<string, string> = {};

  const filesKey = /"files"\s*:\s*(?=\{)/i.exec(source);
  let first: RegExpExecArray | null = null;
  if (filesKey) {
    const firstFile = /\{\s*"([^"\n\r]+)"\s*:\s*"/y;
    firstFile.lastIndex = filesKey.index + filesKey[0].length;
    first = firstFile.exec(source);
  } else {
    for (const match of source.matchAll(/\{\s*"([^"\n\r]+)"\s*:\s*"/g)) {
      if (!FILE_PATH.test(match[1].trim())) continue;
      first = match;
      break;
    }
  }
  if (!first) return null;

  const head = source.slice(0, first.index + 1);
  const depth = openBraces(head);
  // Fewer braces than needed are accepted at the end of a finished answer only.
  const isFinished = tagged === null || /<\/quill-artifact>/i.test(content);
  let path = first[1].trim();
  let start = first.index + first[0].length;
  let after: string | null = null;
  /** The most braces after a quote that was read as code. */
  let skipped = 0;

  for (let at = source.indexOf('"', start); at >= 0; at = source.indexOf('"', at + 1)) {
    if (isEscaped(source, at)) continue;

    const nextKey = /"\s*(?:,\s*)?"([^"\n\r]+)"\s*:(\s*")?/y;
    nextKey.lastIndex = at;
    const next = nextKey.exec(source);
    if (next) {
      if (!next[2] || !FILE_PATH.test(next[1].trim())) return null;
      files[path] = decodeJsonStringValue(source.slice(start, at));
      path = next[1].trim();
      start = nextKey.lastIndex;
      at = start - 1;
      continue;
    }

    // The name of another file inside this one: the quote between them is missing.
    const innerKey = /"([^"\n\r]+)"\s*:\s*"/y;
    innerKey.lastIndex = at;
    const inner = innerKey.exec(source);
    if (inner && FILE_PATH.test(inner[1].trim())) return null;

    const mapEnd = /"\s*(?:,\s*)?(\}[\s}]*)(,\s*"([^"\n\r]+)"\s*:)?/y;
    mapEnd.lastIndex = at;
    const end = mapEnd.exec(source);
    if (!end) {
      // A quote and a comma separate two files: here, the name of the next one cannot be read.
      if (/^"\s*,/.test(source.slice(at, at + 20))) return null;
      continue;
    }
    if (end[3] && FILE_PATH.test(end[3].trim())) return null;
    const closed = end[1].replace(/\s/g, "").length;
    const isLast = mapEnd.lastIndex === source.length && isFinished;
    if (!end[2] && closed < depth && !isLast) {
      skipped = Math.max(skipped, closed);
      continue;
    }
    // One brace short, that code could be the real end; a short end leaves the same doubt.
    if (skipped > 0 && (skipped >= depth - 1 || (!end[2] && closed < depth))) return null;
    files[path] = decodeJsonStringValue(source.slice(start, at));
    after = textAfterJson(source, at + 1, depth);
    break;
  }

  // Another end after this one: either could be the right one.
  if (after === null || /"\s*(?:,\s*)?\}/.test(after)) return null;
  const hasText = after.replace(/^[\s}]+/, "") !== "";
  if (hasText && tagged === null && !/"artifactVersion"\s*:/i.test(source)) return null;

  // Root files (package.json) count, but only next to a real path: one quoted name proves nothing.
  if (!Object.keys(files).some(looksLikeFilePath)) return null;

  const titleMatch = head.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/i);
  const title = titleMatch?.[1] ? decodeLooseJsonString(titleMatch[1]).trim() : "";
  const declared = /"type"\s*:\s*"(react-app|nextjs-bundle)"/.exec(head)?.[1] as FileBundleArtifact["type"] | undefined;
  const type = declared ?? inferBundleTypeFromFiles(files);

  return {
    artifactVersion: 1,
    type,
    title: title || (type === "nextjs-bundle" ? "Next.js Bundle" : "React App"),
    payload: {
      files,
      entry: type === "react-app" ? inferEntryFromFiles(files) : undefined,
    },
  };
}

/**
 * The title and metadata come from the model. The chat, the Canvas and the database show the title
 * as text: anything else (an object, a list) would stop the whole page from rendering.
 */
function withSafeLabels(candidate: Record<string, unknown>): BuilderArtifact {
  const { title, metadata, ...rest } = candidate;
  return {
    ...rest,
    ...(typeof title === "string" ? { title } : {}),
    ...(hasRecord(metadata) && !Array.isArray(metadata) ? { metadata } : {}),
  } as BuilderArtifact;
}

function validateArtifact(candidate: unknown): BuilderArtifact | null {
  if (!hasRecord(candidate)) return null;
  if (candidate.artifactVersion !== 1) return null;

  const type = candidate.type;
  const payload = candidate.payload;
  if (type !== "page" && type !== "react-app" && type !== "nextjs-bundle" && type !== "document") {
    return null;
  }

  if (!hasRecord(payload)) return null;

  if (type === "page") {
    if (typeof payload.html !== "string" || !payload.html.trim()) return null;
    return withSafeLabels(candidate);
  }

  if (type === "document") {
    if (typeof payload.markdown !== "string" || !payload.markdown.trim()) return null;
    return withSafeLabels(candidate);
  }

  if (!isStringRecord(payload.files) || Object.keys(payload.files).length === 0) return null;
  if (payload.entry !== undefined && typeof payload.entry !== "string") return null;
  if (
    payload.dependencies !== undefined &&
    (!Array.isArray(payload.dependencies) || payload.dependencies.some((dep) => typeof dep !== "string"))
  ) {
    return null;
  }

  return withSafeLabels(candidate);
}

function unwrapEnvelope(parsed: unknown): unknown {
  if (!hasRecord(parsed)) return parsed;
  if (hasRecord(parsed.artifact)) {
    // Accept envelope form:
    // {
    //   "artifactVersion": 1,
    //   "artifact": { "type": "nextjs-bundle", "payload": { ... } }
    // }
    // by preserving version metadata for downstream validation.
    if ((parsed.artifact as Record<string, unknown>).artifactVersion === undefined) {
      return {
        ...(parsed.artifact as Record<string, unknown>),
        artifactVersion: parsed.artifactVersion,
      };
    }
    return parsed.artifact;
  }
  return parsed;
}

function extractTaggedArtifactJson(content: string): string | null {
  const open = /<quill-artifact>/i.exec(content);
  if (!open) return null;
  const start = open.index + open[0].length;
  // Tolerate truncated outputs where the opening tag exists but closing tag is missing.
  const length = content.slice(start).search(/<\/quill-artifact>/i);
  const body = content.slice(start, length < 0 ? undefined : start + length).trim();
  return body.replace(/^```\w*\s*/, "").replace(/```$/, "").trim() || null;
}

/**
 * Fixes the usual slips of a model in a finished artifact: raw line breaks and invalid escapes
 * (\', \`, \$, a backslash before a space) in strings, trailing commas, wrong number of closing braces. A text that ends inside
 * a string is cut: it is left alone.
 */
function repairLooseJson(input: string, mustBeClosed = false): string | null {
  const open: string[] = [];
  const out: string[] = [];
  let inString = false;
  /** Where the last comma is in `out`, while only spaces follow it. */
  let comma = -1;

  for (let i = Math.max(0, input.indexOf("{")); i < input.length; i += 1) {
    const char = input[i];
    if (inString) {
      if (char === "\\") {
        const next = input[i + 1] ?? "";
        const valid = next === "u" ? /^[0-9a-f]{4}$/i.test(input.slice(i + 2, i + 6)) : next !== "" && '"\\/bfnrt'.includes(next);
        if (valid) {
          out.push(char, next);
          i += 1;
        } else if (!/^['`$ ]$/.test(next)) {
          out.push("\\\\");
        }
      } else if (char < " ") {
        out.push(JSON.stringify(char).slice(1, -1));
      } else {
        if (char === '"') inString = false;
        out.push(char);
      }
      continue;
    }

    if (char === "}" || char === "]") {
      if (open.pop() !== char) return null;
      if (comma >= 0) out[comma] = "";
    } else if (char === '"') {
      inString = true;
    } else if (char === "{" || char === "[") {
      open.push(char === "{" ? "}" : "]");
    }
    out.push(char);
    if (char === ",") comma = out.length - 1;
    else if (!/\s/.test(char)) comma = -1;
    if (open.length === 0 && char === "}") return out.join("");
  }

  if (inString || open.length === 0 || mustBeClosed) return null;
  if (comma >= 0) out[comma] = "";
  return out.join("") + open.reverse().join("");
}

function parseLooseJson(input: string, mustBeClosed = false): unknown {
  const repaired = repairLooseJson(input, mustBeClosed);
  const parsed = repaired === null ? null : safeJsonParse(repaired);
  const artifact = unwrapEnvelope(parsed);
  const owner = hasRecord(artifact) && hasRecord(artifact.payload) ? artifact.payload : artifact;
  if (!hasRecord(artifact) || !hasRecord(owner) || !hasRecord(owner.files)) return parsed;
  // A file beside "files", or another field in it: a brace is missing or in the wrong place.
  const isFile = (key: string) => FILE_PATH.test(key.trim());
  const isSplit = [...Object.keys(artifact), ...Object.keys(owner)].some(isFile) || !(Array.isArray(owner.files) || Object.keys(owner.files).every(isFile));
  return isSplit ? null : parsed;
}

function decodeLooseJsonString(input: string): string {
  return input
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function salvagePageArtifactFromRawText(content: string): BuilderArtifact | null {
  const hasArtifactHints =
    /<quill-artifact>/i.test(content) ||
    /"artifactVersion"\s*:/i.test(content) ||
    /"type"\s*:\s*"page"/i.test(content);

  if (!hasArtifactHints) return null;

  // Preferred path: recover the html string literal and decode escaped sequences.
  const htmlStringMatch = content.match(/"html"\s*:\s*"((?:\\.|[^"\\])*)"/i);
  const decodedHtml = htmlStringMatch?.[1] ? decodeLooseJsonString(htmlStringMatch[1]).trim() : "";

  let html = decodedHtml;
  if (!html) {
    // Fallback for partially malformed outputs: extract an inline document directly.
    const lower = content.toLowerCase();
    const doctypeStart = lower.indexOf("<!doctype html");
    const htmlStart = doctypeStart >= 0 ? doctypeStart : lower.indexOf("<html");
    if (htmlStart < 0) return null;

    const htmlEnd = lower.indexOf("</html>", htmlStart);
    if (htmlEnd < 0) return null;
    // The <html> of a project is its layout file, not a page: shown alone, it is a blank preview.
    // Only what surrounds it counts: a page can talk about files.
    if (looksLikeFileMap(`${content.slice(0, htmlStart)}\n${content.slice(htmlEnd)}`)) return null;
    html = content.slice(htmlStart, htmlEnd + "</html>".length).trim();
  }

  if (!html || !/<html[\s\S]*<\/html>/i.test(html)) return null;

  const titleMatch = content.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/i);
  const title = titleMatch?.[1] ? decodeLooseJsonString(titleMatch[1]).trim() : "Generated Page";

  return {
    artifactVersion: 1,
    type: "page",
    title,
    payload: {
      html,
    },
  };
}

function extractJsonFence(content: string): string | null {
  const fences = content.match(/```json\n([\s\S]*?)```/gi);
  if (!fences || fences.length === 0) return null;

  for (const fence of fences) {
    const body = fence.replace(/^```json\n/i, "").replace(/```$/i, "").trim();
    if (body.includes("artifactVersion") || body.includes("\"type\"")) {
      return body;
    }
  }
  return null;
}

/**
 * All the files or nothing, as for a file map in broken JSON. The model may forget the very last
 * tag: an answer that ends right after a file is whole. One that was cut never gets here (two-pass-builder.ts).
 */
function parseTaggedFiles(body: string): BuilderArtifact | null {
  const split = splitTaggedFiles(body);
  // The tag names the file: "public/CNAME" needs no extension to be told from another field, as in
  // JSON. With spaces and no extension, it is a description of a file, not its name.
  const isFile = (path: string) =>
    FILE_PATH.test(path) || (isNewPath(path.replace(/^(?:\.?\/)+/, "")) && (!/\s/.test(path) || /\.[\w-]+$/.test(path)));
  if (!split || !Object.keys(split.files).every(isFile)) return null;
  const header = unwrapEnvelope(safeJsonParse(split.header) ?? parseLooseJson(split.header));
  const { payload, ...rest } = hasRecord(header) ? header : {};
  const artifact = { ...rest, payload: { ...(hasRecord(payload) ? payload : {}), files: split.files } };
  return validateArtifact(artifact) ?? coerceLooseToArtifact(artifact);
}

/** "/src/App.js" and "./src/App.js" are "src/App.js": the preview and the exports look for that name. */
function withRelativePaths(artifact: BuilderArtifact | null): BuilderArtifact | null {
  if (artifact?.type !== "react-app" && artifact?.type !== "nextjs-bundle") return artifact;
  const { files, entry } = artifact.payload;
  const relative = (path: string) => path.replace(/^\.?\/+/, "");
  const paths = Object.keys(files);
  // Two paths for one name: they stay as they are, no file is lost.
  if (paths.every((path) => relative(path) === path) || new Set(paths.map(relative)).size < paths.length) return artifact;
  artifact.payload.files = Object.fromEntries(Object.entries(files).map(([path, content]) => [relative(path), content]));
  if (entry) artifact.payload.entry = relative(entry);
  return artifact;
}

export function parseBuilderArtifact(content: string): BuilderArtifact | null {
  return withRelativePaths(readArtifact(content));
}

function readArtifact(content: string): BuilderArtifact | null {
  if (!content.trim()) return null;

  const tagged = extractTaggedArtifactJson(content);
  if (tagged) {
    // Only a finished block is repaired: while the answer streams in, it is just not complete yet.
    const finished = /<\/quill-artifact>/i.test(content);
    if (safeJsonParse(tagged) === null && hasTaggedFiles(tagged)) return parseTaggedFiles(tagged);
    const json = safeJsonParse(tagged) ?? (finished ? parseLooseJson(tagged) : null);
    const parsed = withTextFiles(unwrapEnvelope(json));
    const artifact = validateArtifact(parsed) ?? coerceLooseToArtifact(parsed);
    if (artifact) return artifact;
  }

  const jsonFence = extractJsonFence(content);
  if (jsonFence) {
    const parsed = withTextFiles(unwrapEnvelope(safeJsonParse(jsonFence) ?? parseLooseJson(jsonFence)));
    // Without a version, a fence with files in it may only be an example.
    const artifact = validateArtifact(parsed) ?? (/"artifactVersion"\s*:/.test(jsonFence) ? coerceLooseToArtifact(parsed) : null);
    if (artifact) return artifact;
  }

  // Without its tag, only a block whose braces all close is read: another one is not finished.
  const envelope = tagged ? -1 : content.search(/\{\s{0,99}"artifactVersion"\s{0,99}:/);
  if (envelope >= 0) {
    const parsed = withTextFiles(unwrapEnvelope(parseLooseJson(content.slice(envelope), true)));
    const artifact = validateArtifact(parsed) ?? coerceLooseToArtifact(parsed);
    if (artifact) return artifact;
  }

  const direct = withTextFiles(unwrapEnvelope(safeJsonParse(content.trim())));
  const validatedDirect = validateArtifact(direct);
  if (validatedDirect) return validatedDirect;

  const coercedDirect = coerceLooseToArtifact(direct);
  if (coercedDirect) return coercedDirect;

  const salvagedPage = salvagePageArtifactFromRawText(content);
  if (salvagedPage) return salvagedPage;

  // Last-resort salvage for partial file-map outputs that are not valid standalone JSON.
  return salvageFileMapFromRawText(content);
}

/** `before` and `after` without the code block that opens at the end of one and closes at the start of the other. */
function withoutFence(before: string, after: string): [before: string, after: string] {
  const fence = before.trimEnd().lastIndexOf("```");
  const isOpen = fence >= 0 && /^```\w*$/.test(before.slice(fence).trimEnd());
  const rest = after.trimStart();
  return isOpen && /^```(?!\w)/.test(rest) ? [before.slice(0, fence), rest.slice(3)] : [before, after];
}

/** The text before and after the JSON that starts at `start`, or null when its end is not sure. A brace too many is not text. */
function aroundJson(content: string, start: number): [before: string, after: string] | null {
  const after = start < 0 ? null : textAfterJson(content, start, 0);
  if (after === null || parseLooseJson(content.slice(start, content.length - after.length), true) === null) return null;
  return withoutFence(content.slice(0, start), after.replace(/^\s*[}\]]+/, ""));
}

function aroundTags(content: string): [before: string, after: string] | null {
  const open = /<quill-artifact>/i.exec(content);
  if (!open) return null;
  const start = open.index + open[0].length;
  const length = content.slice(start).search(/<\/quill-artifact>/i);
  if (length < 0) return null;
  const body = content.slice(start, start + length);
  const json = body.indexOf("{");
  if (json < 0) return null;
  // Something else than the JSON between the tags would be lost.
  const inside = withoutFence(body.slice(0, json), (textAfterJson(body, json, 0) ?? "?").replace(/^[\s}\]]+/, ""));
  if (inside.some((text) => text.trim())) return null;
  return withoutFence(content.slice(0, open.index), content.slice(start + length + "</quill-artifact>".length));
}

/**
 * The text before and after the creation that `parseBuilderArtifact` reads in an answer, without its
 * tags or code block. Null when there is none, or when a part of the text could be lost.
 */
export function textAroundCreation(content: string): [before: string, after: string] | null {
  const shown = parseBuilderArtifact(content);
  if (!shown) return null;
  const isShown = (around: [string, string] | null): around is [string, string] =>
    around !== null &&
    JSON.stringify(parseBuilderArtifact(content.slice(around[0].length, content.length - around[1].length))) === JSON.stringify(shown);

  const tagged = aroundTags(content);
  if (tagged) return isShown(tagged) ? tagged : null;
  if (/<quill-artifact>/i.test(content)) return null;
  const starts = [
    content.search(/\{\s{0,99}"artifactVersion"\s{0,99}:/),
    content.indexOf("{", Math.max(0, content.search(/```json\n/i))),
  ];
  for (const start of starts) {
    const around = aroundJson(content, start);
    if (isShown(around)) return around;
  }
  return null;
}

/** What JSON.parse stops on, in words of our own: its message quotes the text. */
const JSON_FAULTS: ReadonlyArray<[RegExp, string]> = [
  [/bad control character/i, "raw_line_break"],
  [/escape/i, "bad_escape"],
  [/unterminated string|end of JSON/i, "cut"],
  [/after (?:property value|array element)|expected ','/i, "quote_or_comma"],
  [/property name/i, "property_name"],
];

function jsonFault(input: string): string | null {
  try {
    JSON.parse(input);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return JSON_FAULTS.find(([pattern]) => pattern.test(message))?.[1] ?? "other";
  }
}

/** Why `parseBuilderArtifact` gives nothing, for the logs: never a word of the answer. */
export function unreadableReason(content: string): string {
  const tagged = extractTaggedArtifactJson(content);
  if (!tagged && !/"artifactVersion"\s*:/.test(content)) return "no_creation";
  if (tagged && hasTaggedFiles(tagged)) return "tagged_files";
  const json = tagged ?? content.slice(content.indexOf("{"));
  const fault = jsonFault(json);
  const parsed = unwrapEnvelope(safeJsonParse(json) ?? parseLooseJson(json));
  if (!hasRecord(parsed)) return `json_${fault ?? "not_an_object"}`;
  const files = hasRecord(parsed.payload) ? parsed.payload.files : parsed.files;
  if (hasRecord(files)) return filesAsText(files) ? "files_refused" : "file_not_text";
  return hasRecord(parsed.payload) ? "payload_refused" : "no_payload";
}

const STARTS_AS_CREATION = /^\s*(?:```\w*\s*)?(?:<quill-artifact>|\{\s*"artifactVersion"\s*:)/i;
/** After a sentence such as "Here is your app:". An example of the format is shorter than a creation. */
const HOLDS_CREATION = /<quill-artifact>\s*\{\s*"|\{\s*"artifactVersion"\s*:/i;
const MIN_CREATION_LENGTH = 400;

function holdsCreation(content: string): boolean {
  const start = content.search(HOLDS_CREATION);
  if (start < 0) return false;
  const end = content.indexOf("</quill-artifact>", start);
  const creation = content.slice(start, end < 0 ? undefined : end);
  return creation.length >= MIN_CREATION_LENGTH && (creation.includes('"payload"') || hasTaggedFiles(creation));
}

/** An answer that is a creation, whole or not, that `parseBuilderArtifact` cannot read. */
export function isUnreadableCreation(content: string): boolean {
  return (STARTS_AS_CREATION.test(content) || holdsCreation(content)) && !parseBuilderArtifact(content);
}

export function shouldAutoOpenCanvas(content: string): boolean {
  const artifact = parseBuilderArtifact(content);
  if (!artifact) return false;
  return artifact.type === "page";
}

/** Highest quality score for a page that has no CSS of its own; below any sane retry threshold. */
export const UNSTYLED_PAGE_MAX_SCORE = 40;

/**
 * Technical quality only. It never expects sections (pricing, testimonials, a call to action): the
 * builder sends a low score back to the model, which would then replace what the user asked for.
 */
export function analyzeArtifactQuality(artifact: BuilderArtifact): ArtifactQuality {
  if (artifact.type === "page") {
    const html = artifact.payload.html.toLowerCase();
    const issues: string[] = [];
    const recommendations: string[] = [];

    const hasHero = /<section[^>]*id=["'][^"']*hero|<h1/i.test(html);
    const hasViewport = /<meta[^>]*name=["']viewport["']/i.test(html);
    const hasMobileMediaQuery = /@media\s*\(max-width:\s*(768|767|640|600)px\)/i.test(html);
    const hasInlineStyles = pageHasOwnStyles(artifact.payload.html) || usesTailwind(artifact.payload.html);

    if (!hasHero) issues.push("Missing H1 heading.");
    if (!hasViewport) issues.push("Missing mobile viewport meta tag.");
    if (!hasInlineStyles) {
      issues.push(
        "No CSS of its own: add a complete inline <style> block. External stylesheets and CDNs do not load in the preview.",
      );
    }

    if (!hasMobileMediaQuery) recommendations.push("Add mobile media queries for small screens.");

    const rawScore = Math.max(0, Math.min(100, 100 - issues.length * 18 - recommendations.length * 6));
    // A page without its own CSS renders as a raw document in the preview: never good enough,
    // whatever else it has, so the builder always retries it.
    const score = hasInlineStyles ? rawScore : Math.min(rawScore, UNSTYLED_PAGE_MAX_SCORE);
    return { score, issues, recommendations };
  }

  if (artifact.type === "react-app" || artifact.type === "nextjs-bundle") {
    const readiness = analyzeBundleReadiness(artifact.type, artifact.payload.files, artifact.payload.entry);
    const issues = [...readiness.errors];
    const recommendations = [...readiness.warnings];
    const score = Math.max(0, Math.min(100, 100 - issues.length * 20 - recommendations.length * 8));
    return { score, issues, recommendations };
  }

  if (artifact.type !== "document") {
    return { score: 0, issues: ["Unsupported artifact type for quality analysis."], recommendations: [] };
  }

  const markdown = artifact.payload.markdown.trim();
  const hasHeadings = /^#{1,3}\s+/m.test(markdown);
  const hasList = /^(-|\*|\d+\.)\s+/m.test(markdown);
  const issues: string[] = [];
  const recommendations: string[] = [];

  if (markdown.length < 180) issues.push("Document content is very short.");
  if (!hasHeadings) recommendations.push("Add headings to improve scanability.");
  if (!hasList) recommendations.push("Add bullet or numbered lists for structure.");

  const score = Math.max(0, Math.min(100, 100 - issues.length * 20 - recommendations.length * 8));
  return { score, issues, recommendations };
}
