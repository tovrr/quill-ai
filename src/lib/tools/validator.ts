import path from "path";
import vm from "vm";
import type TypeScript from "typescript";

import { isClientFile, needsClient } from "@/lib/builder/next-project";
import { isOverTime, withinTime } from "@/lib/tools/time-limit";

type FileMap = Record<string, string>;

export type ValidationIssue = {
  file: string;
  /** 1-based, when the issue points at a place in the file. */
  line?: number;
  column?: number;
  kind: "path" | "limit" | "syntax" | "json" | "import";
  message: string;
};

export type ValidationResult = {
  success: boolean;
  exitCode: number;
  /** The first issues as text, one per line ("file:line:column message"). */
  details?: string;
  /** At most VALIDATION_LIMITS.maxIssues issues; `totalIssues` has the full count. */
  issues?: ValidationIssue[];
  totalIssues?: number;
  checkedFiles?: number;
  /** The check reached its time limit: the issues of the files read before it, and there may be others. */
  isPartial?: true;
};

// Generated bundles are small; these bound the work done inside a chat request.
export const VALIDATION_LIMITS = {
  maxFiles: 200,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 5 * 1024 * 1024,
  maxIssues: 50,
  /** For a check, unless its caller gives a budget. */
  maxMs: 1_000,
  /** For the output of one file. */
  maxOutputMs: 400,
} as const;

/** The time that checks may still take. Each one takes its own from it. */
export type CheckBudget = { leftMs: number };
const defaultBudget = (): CheckBudget => ({ leftMs: VALIDATION_LIMITS.maxMs });

function withinBudget(budget: CheckBudget, check: () => void): void {
  const start = performance.now();
  try {
    withinTime(Math.max(1, Math.floor(budget.leftMs)), check);
  } finally {
    budget.leftMs -= performance.now() - start;
  }
}

const SCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json"];
const VIRTUAL_BASE = path.resolve("/quill-bundle");

// The compiler is large (several MB): load it on the first validation, not when the chat route
// starts, so requests that build no app do not pay for it.
let tsModule: Promise<typeof TypeScript> | null = null;
function loadTypeScript(): Promise<typeof TypeScript> {
  tsModule ??= import("typescript").then((m) => (m as { default?: typeof TypeScript }).default ?? (m as typeof TypeScript));
  return tsModule;
}

/**
 * The absolute path of `rel` inside `base`, or null when `rel` is absolute, empty, holds a
 * NUL byte or leaves `base` (`../`, `a/../../`). A leading slash is treated as relative.
 */
export function resolveInside(base: string, rel: string): string | null {
  if (typeof rel !== "string" || rel.includes("\0")) return null;
  const trimmed = rel.replace(/^[\\/]+/, "");
  if (!trimmed || path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return null;
  const dest = path.resolve(base, trimmed);
  const fromBase = path.relative(base, dest);
  if (!fromBase || fromBase.startsWith("..") || path.isAbsolute(fromBase)) return null;
  return dest;
}

/** The bundle-relative POSIX form of a safe path ("/src/a.ts" → "src/a.ts"), or null. */
function normalize(rel: string): string | null {
  const dest = resolveInside(VIRTUAL_BASE, rel);
  if (!dest) return null;
  return path.relative(VIRTUAL_BASE, dest).split(path.sep).join("/");
}

const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

/**
 * How a script is read: without its JSDoc, which no check uses. The files of these names are modules
 * whatever they hold.
 */
const readingOptions = (ts: typeof TypeScript, file: string): TypeScript.CreateSourceFileOptions => ({
  languageVersion: ts.ScriptTarget.ESNext,
  jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
  ...(/\.[cm][jt]s$/i.test(file) && {
    setExternalModuleIndicator: (source: TypeScript.SourceFile & { externalModuleIndicator?: unknown }) => void (source.externalModuleIndicator = true),
  }),
});

const compilerOptions = (ts: typeof TypeScript) => ({
  allowJs: true,
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
});

/** The parser's diagnostics, JSX included, and types written in a JavaScript file. Writes no output. */
function readSyntax(ts: typeof TypeScript, file: string, content: string): readonly TypeScript.Diagnostic[] {
  const source = ts.createSourceFile(file, content, readingOptions(ts, file));
  const program = ts.createProgram([file], { ...compilerOptions(ts), noLib: true, noResolve: true }, {
    getSourceFile: (name) => (name === file ? source : undefined),
    writeFile: () => {},
    getDefaultLibFileName: () => "lib.d.ts",
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => "",
    getNewLine: () => "\n",
    fileExists: (name) => name === file,
    readFile: () => undefined,
    directoryExists: () => true,
    getDirectories: () => [],
  });
  return program.getSyntacticDiagnostics(source);
}

function syntaxIssues(ts: typeof TypeScript, file: string, content: string): ValidationIssue[] {
  // Syntax only: the bundle's dependencies (react, next, @types) are not here, so a type check
  // would report every import.
  if (DECLARATION_FILE.test(file)) return [];
  return readSyntax(ts, file, content).map((d) => {
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
    return {
      file,
      ...(pos ? { line: pos.line + 1, column: pos.character + 1 } : {}),
      kind: "syntax" as const,
      message: `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`,
    };
  });
}

function jsonIssue(file: string, content: string): ValidationIssue | null {
  try {
    JSON.parse(content);
    return null;
  } catch (error) {
    return { file, kind: "json", message: error instanceof Error ? error.message : "Invalid JSON" };
  }
}

/** The packages the React preview has (react-preview-html.ts). */
const PREVIEW_PACKAGES = new Set(["react", "react-dom", "react-dom/client", "react/jsx-runtime"]);
/** What its own "uuid" exports. */
const PREVIEW_UUID = new Set(["v1", "v4", "v7", "validate"]);
const BUILD_FILE = /(?:^|\/)(?:[\w.-]+\.config|setupTests|[\w.-]+\.(?:test|spec))\.[cm]?[jt]sx?$/i;

/** Whether every import of uuid in the file takes, by name, what the preview has. */
function uuidWorks(ts: typeof TypeScript, code: string, count: number): boolean {
  if (count === 0) return true;
  const named = ts.createSourceFile("app.js", code, readingOptions(ts, "app.js")).statements.filter((statement) => {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return false;
    if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== "uuid") return false;
    if (ts.isImportDeclaration(statement) && statement.importClause?.name) return false;
    const list = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : statement.exportClause;
    if (!list || (!ts.isNamedImports(list) && !ts.isNamedExports(list))) return false;
    return [...list.elements].every((element) => PREVIEW_UUID.has((element.propertyName ?? element.name).text));
  });
  return named.length === count;
}

const importedNames = (ts: typeof TypeScript, code: string) => ts.preProcessFile(code, true, true).importedFiles.map((ref) => ref.fileName);

/** The file without its types, or null when that takes too long. */
function withoutTypes(ts: typeof TypeScript, file: string, content: string): string | null {
  try {
    return withinTime(VALIDATION_LIMITS.maxOutputMs, () => ts.transpileModule(content, { fileName: file, compilerOptions: compilerOptions(ts), jsDocParsingMode: ts.JSDocParsingMode.ParseNone }).outputText);
  } catch (error) {
    if (isOverTime(error)) return null;
    throw error;
  }
}

/** The packages and the path aliases a React app imports and its preview lacks: it would stay blank. Its build and test files never run there. */
function packageIssues(ts: typeof TypeScript, file: string, content: string): ValidationIssue[] {
  if (BUILD_FILE.test(file) || DECLARATION_FILE.test(file)) return [];
  if (importedNames(ts, content).every((name) => PREVIEW_PACKAGES.has(name) || /^\.\.?\//.test(name))) return [];
  // Read from the output: an import of types only is gone there, as it is in the preview.
  const output = withoutTypes(ts, file, content);
  if (output === null) return [];
  const names = importedNames(ts, output);
  const hasUuid = uuidWorks(ts, output, names.filter((name) => name === "uuid").length);
  const unknown = [...new Set(names)].filter((name) => name !== "uuid" || !hasUuid);
  const aliases = unknown
    .filter((name) => /^(?:[@~]?\/|#)/.test(name))
    .map((name) => ({ file, kind: "import" as const, message: `The preview has no alias for "${name}": import the file by its relative path` }));
  const packages = unknown
    .filter((name) => /^(?:@[\w.-]+\/)?[\w-]/.test(name) && !name.includes(":") && !PREVIEW_PACKAGES.has(name))
    .map((name) => ({
      file,
      kind: "import" as const,
      message:
        name === "uuid"
          ? `The preview has only these names of "uuid", imported by name: ${[...PREVIEW_UUID].join(", ")}`
          : `The preview has no package "${name}": write what it does in the files of the app`,
    }));
  return [...aliases, ...packages];
}

/** `export default App;` in a file that names App nowhere else: the model renamed the component. */
function exportIssue(file: string, content: string): ValidationIssue | null {
  const found = /^export default ([A-Za-z_$][\w$]*);?[ \t]*\r?$/m.exec(content);
  if (!found || /^(?:null|undefined|true|false)$/.test(found[1]) || content.split(new RegExp(`(?<![\\w$])${found[1].replace(/\$/g, "\\$")}(?![\\w$])`)).length > 2) return null;
  return { file, kind: "syntax", message: `"${found[1]}" is exported but defined nowhere in this file` };
}

/** Relative imports ("./x", "../y") that point at no file of the bundle. */
function importIssues(ts: typeof TypeScript, file: string, content: string, files: Set<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const dir = path.posix.dirname(file);
  for (const ref of ts.preProcessFile(content, true, true).importedFiles) {
    const spec = ref.fileName;
    if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
    const target = path.posix.normalize(path.posix.join(dir, spec.split(/[?#]/)[0]));
    if (target.startsWith("..")) {
      issues.push({ file, kind: "import", message: `Import "${spec}" leaves the bundle` });
      continue;
    }
    const candidates = [
      target,
      ...RESOLVE_EXTENSIONS.map((ext) => target + ext),
      ...RESOLVE_EXTENSIONS.map((ext) => `${target}/index${ext}`),
    ];
    // "./a.js" written for "./a.ts" (TypeScript ESM style).
    const stem = target.replace(/\.(?:js|jsx|mjs|cjs)$/i, "");
    if (stem !== target) candidates.push(...[".ts", ".tsx", ".mts", ".cts"].map((ext) => stem + ext));
    if (!candidates.some((c) => files.has(c))) {
      issues.push({ file, kind: "import", message: `Import "${spec}" matches no file of the bundle` });
    }
  }
  return issues;
}

/** Whether the code itself calls what `needsClient` looks for: a comment or a shown text may only name it. */
function runsInBrowser(ts: typeof TypeScript, file: string, content: string): boolean {
  const nodes: TypeScript.Node[] = [ts.createSourceFile(file, content, readingOptions(ts, file))];
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    if (ts.isCallExpression(node)) {
      const called = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      if (ts.isIdentifier(called) && needsClient(`${called.text}(`)) return true;
    } else if (ts.isJsxAttribute(node)) {
      if (ts.isIdentifier(node.name) && needsClient(` ${node.name.text}={`)) return true;
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const isTypeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      const from = node.moduleSpecifier;
      if (!isTypeOnly && from && ts.isStringLiteral(from) && needsClient(`"${from.text}"`)) return true;
    }
    ts.forEachChild(node, (child) => void nodes.push(child));
  }
  return false;
}

/** What stops a Next.js project and that no syntax check sees. */
function nextIssues(ts: typeof TypeScript, file: string, content: string, files: Map<string, string>): ValidationIssue[] {
  if (BUILD_FILE.test(file) || DECLARATION_FILE.test(file)) return [];
  const issues: ValidationIssue[] = [];
  if (isClientFile(content) && /^export const metadata\b/m.test(content)) {
    issues.push({ file, kind: "import", message: 'A file with "use client" cannot export metadata: move the client code to a component of its own' });
  }
  if (!isClientFile(content) && /^export const metadata\b/m.test(content) && needsClient(content) && runsInBrowser(ts, file, content)) {
    issues.push({ file, kind: "import", message: 'This file exports metadata and needs "use client": move the client code to a component of its own' });
  }
  // Other folders than these two need a tsconfig.json that says so.
  const config = files.get("tsconfig.json") ?? files.get("jsconfig.json") ?? "";
  const ownAlias = /"@\/\*"\s*:\s*\[\s*"(?!(?:\.\/)?(?:src\/)?\*")/.test(config);
  if (ownAlias) return issues;
  // An import that the file never uses stops Next.js too. One of types only does not.
  const code = content.replace(/^import\s+type\s[^;"']{0,2000}["'][^"'\n]*["'];?/gm, "");
  for (const { fileName } of ts.preProcessFile(code, true, true).importedFiles) {
    if (!fileName.startsWith("@/")) continue;
    const name = fileName.slice(2);
    const found = [name, `src/${name}`].some((path) =>
      [path, ...RESOLVE_EXTENSIONS.flatMap((ext) => [path + ext, `${path}/index${ext}`, path.replace(/\.jsx?$/, ext)])].some((candidate) => files.has(candidate)),
    );
    if (!found) issues.push({ file, kind: "import", message: `Import "${fileName}" matches no file of the project` });
  }
  return issues;
}

function result(issues: ValidationIssue[], checkedFiles: number): ValidationResult {
  if (issues.length === 0) return { success: true, exitCode: 0, issues: [], checkedFiles };
  const shown = issues.slice(0, VALIDATION_LIMITS.maxIssues);
  const details = shown
    .map((i) => `${i.file}${i.line ? `:${i.line}:${i.column}` : ""} ${i.message}`)
    .concat(issues.length > shown.length ? [`… ${issues.length - shown.length} more`] : [])
    .join("\n");
  return { success: false, exitCode: 1, details, issues: shown, totalIssues: issues.length, checkedFiles };
}

/**
 * Checks a generated bundle in memory: safe paths, size limits, the syntax of every script
 * (TS, TSX, JS, JSX, ESM), JSON files, relative imports that point at a missing file, and a
 * default export that is defined nowhere. With `isReactApp`, also the packages that the preview
 * lacks; for a Next.js project, "@/" imports without a file and metadata in a client file. It writes nothing to disk and starts no process. It does not check types.
 * Over its time, it returns the issues of the files it has read, or throws when they have none.
 */
export async function validateGeneratedModule(input: FileMap, isReactApp = false, budget = defaultBudget()): Promise<ValidationResult> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return result([{ file: "", kind: "path", message: "Expected a map of file paths to contents" }], 0);
  }

  const entries = Object.entries(input);
  if (entries.length > VALIDATION_LIMITS.maxFiles) {
    return result(
      [{ file: "", kind: "limit", message: `Too many files: ${entries.length} (max ${VALIDATION_LIMITS.maxFiles})` }],
      0,
    );
  }

  // Every path is checked before any content: one unsafe name refuses the whole bundle.
  const files = new Map<string, string>();
  let total = 0;
  for (const [rel, raw] of entries) {
    const file = normalize(rel);
    if (!file) return result([{ file: rel, kind: "path", message: `Unsafe file path: ${JSON.stringify(rel)}` }], 0);
    const content = String(raw ?? "");
    const bytes = Buffer.byteLength(content, "utf8");
    total += bytes;
    if (bytes > VALIDATION_LIMITS.maxFileBytes) {
      return result([{ file, kind: "limit", message: `File too large: ${bytes} bytes` }], 0);
    }
    if (total > VALIDATION_LIMITS.maxTotalBytes) {
      return result([{ file, kind: "limit", message: `Bundle too large: over ${VALIDATION_LIMITS.maxTotalBytes} bytes` }], 0);
    }
    files.set(file, content);
  }

  const ts = await loadTypeScript();
  const names = new Set(files.keys());
  const issues: ValidationIssue[] = [];
  const isNext = !isReactApp && /"next"\s*:/.test(files.get("package.json") ?? "");
  let checkedFiles = 0;
  try {
    withinBudget(budget, () => {
      for (const [file, content] of files) {
        const found: ValidationIssue[] = [];
        if (SCRIPT.test(file)) {
          found.push(...syntaxIssues(ts, file, content), ...importIssues(ts, file, content, names));
          if (isReactApp) found.push(...packageIssues(ts, file, content));
          if (isNext) found.push(...nextIssues(ts, file, content, files));
          const undefinedExport = exportIssue(file, content);
          if (undefinedExport) found.push(undefinedExport);
        } else if (/\.json$/i.test(file)) {
          const issue = jsonIssue(file, content);
          if (issue) found.push(issue);
        }
        issues.push(...found);
        checkedFiles++;
      }
    });
  } catch (error) {
    if (!isOverTime(error) || issues.length === 0) throw error;
    return { ...result(issues, checkedFiles), isPartial: true };
  }
  return result(issues, checkedFiles);
}

const PAGE_FILE = "index.html";
/** A comment, so that a script inside one is left out, or a script. */
const COMMENT_OR_SCRIPT = /<!--|<script\b/gi;
const SCRIPT_END = /<\/script>/gi;
const SCRIPT_TYPE = /\btype\s*=\s*["']?([^"'\s>]+)/i;

/** Where the tag that starts at `from` ends, or 0. A ">" in a quoted attribute does not end it. */
function tagEnd(html: string, from: number): number {
  const next = /=\s*(["'])|>/g;
  next.lastIndex = from;
  for (let match = next.exec(html); match; match = next.exec(html)) {
    if (!match[1]) return next.lastIndex;
    next.lastIndex = html.indexOf(match[1], next.lastIndex) + 1;
    if (next.lastIndex === 0) break;
  }
  return 0;
}

/**
 * Whether the engine reads the code as a classic script, which it compiles here and never runs. Such
 * a script may start with an HTML comment or hold a number like 010, and TypeScript refuses both.
 */
function isClassicScript(code: string): boolean {
  try {
    return Boolean(new vm.Script(code));
  } catch {
    return false;
  }
}

/**
 * Checks the syntax of the scripts written in a page. One wrong quote, such as 'Format d'email',
 * stops the whole script: the page shows, and nothing in it answers.
 */
export async function validatePageScripts(html: string, budget = defaultBudget()): Promise<ValidationResult> {
  if (Buffer.byteLength(html, "utf8") > VALIDATION_LIMITS.maxFileBytes) return result([], 0);
  const ts = await loadTypeScript();
  let issues: ValidationIssue[] = [];
  withinBudget(budget, () => void (issues = pageScriptIssues(ts, html)));
  return result(issues, 1);
}

function pageScriptIssues(ts: typeof TypeScript, html: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let lines = 0;
  let counted = 0;
  for (let at = 0; ; ) {
    COMMENT_OR_SCRIPT.lastIndex = at;
    const match = COMMENT_OR_SCRIPT.exec(html);
    if (!match) break;
    if (match[0] === "<!--") {
      at = html.indexOf("-->", match.index + 4) + 3;
      if (at < 3) break;
      continue;
    }
    const start = tagEnd(html, match.index);
    SCRIPT_END.lastIndex = start;
    const end = start > 0 ? SCRIPT_END.exec(html) : null;
    if (!end) break;
    at = SCRIPT_END.lastIndex;
    const attributes = html.slice(match.index, start);
    const code = html.slice(start, end.index);
    if (!code.trim() || /\bsrc\s*=/i.test(attributes)) continue;
    const type = SCRIPT_TYPE.exec(attributes)?.[1];
    if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(type)) continue;
    if (!/^module$/i.test(type ?? "") && isClassicScript(code)) continue;
    // An issue then gives its line in the page.
    lines += html.slice(counted, start).split("\n").length - 1;
    counted = start;
    const before = lines;
    try {
      // The name decides how the code is read: plain JavaScript.
      issues.push(...syntaxIssues(ts, "page.js", code).map((issue) => ({ ...issue, file: PAGE_FILE, line: (issue.line ?? 1) + before })));
    } catch {
      // Code too deep for the compiler to read: nothing is known about it.
    }
  }
  return issues;
}

const validator = { validateGeneratedModule };

export default validator;
