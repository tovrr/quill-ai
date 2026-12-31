import type tsModule from "typescript";
import { readPackageJson } from "@/lib/builder/next-config";
import { getPreviewEntry } from "@/lib/react-preview-html";

type Files = Record<string, string>;
type Options = { title: string; entry?: string; styles?: { head: string; body: string } };

/** The preview runs React 19, whatever the project says (react-preview-html.ts). */
const REACT = { react: "^19.0.0", "react-dom": "^19.0.0" };
const TOOLS = { "@vitejs/plugin-react": "^6.4.0", vite: "^8.4.6" };

/**
 * Settings of other build tools, or for packages that the project does not install: the preview
 * ignores them, and one of them is enough to stop a build. The Tailwind CSS is already made.
 */
const REPLACED =
  /^(?:(?:public\/|src\/)?index\.html|(?:src\/)?package\.json|package-lock\.json|tsconfig(?:\.\w+)?\.json|\.babelrc|(?:.*\/)?(?:vite|craco|postcss|tailwind|babel|webpack)\.config\.\w+)$/;

const SCRIPT = /\.[jt]sx?$/;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function indexHtml(files: Files, { title, styles }: Options, entry: string): string {
  const own = files["index.html"] ?? files["public/index.html"] ?? files["src/index.html"] ?? "";
  const lang = /<html\b[^>]{0,500}\blang=["']([\w-]{2,20})["']/i.exec(own)?.[1] ?? "en";
  const ownTitle = /<title>([^<]{1,300})<\/title>/i.exec(own)?.[1].trim();
  // What describes the page and its fonts. Not its scripts, nor files that may be missing.
  const kept = (own.match(/<(?:meta|link)\b[^>]{0,2000}>/gi) ?? []).filter((tag) =>
    /^<meta/i.test(tag)
      ? /\b(?:name|property)=/i.test(tag) && !/["']viewport["']|%PUBLIC_URL%/i.test(tag)
      : /\bhref=["']https:/i.test(tag),
  );
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ownTitle || escapeHtml(title) || "App"}</title>
    ${kept.map((tag) => `${tag}\n    `).join("")}<style>
      html, body, #root { height: 100%; margin: 0; }
      body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: #0b0b13; color: #e7e7f0; }
    </style>
    ${styles?.head ?? ""}
  </head>
  <body>${styles?.body ?? ""}
    <div id="root"></div>
    <script type="module" src="/${escapeHtml(entry)}"></script>
  </body>
</html>
`;
}

/** The object that JSX wants for a style written as text, as the preview reads it. */
function styleObject(text: string): string {
  // A semicolon inside url(data:image/png;base64,...) does not end the rule.
  const parts: string[][] = [];
  let open = false;
  for (const part of text.split(";")) {
    if (open) parts[parts.length - 1].push(part);
    else parts.push([part]);
    if (/[()]/.test(part)) open = part.lastIndexOf("(") > part.lastIndexOf(")");
  }
  const rules = parts
    .map((part) => part.join(";"))
    .flatMap((rule) => {
      const colon = rule.indexOf(":");
      if (colon < 1) return [];
      const name = rule.slice(0, colon).trim();
      const key = name.startsWith("--") ? name : name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      return [`${JSON.stringify(key)}: ${JSON.stringify(rule.slice(colon + 1).trim())}`];
    });
  return `{{ ${rules.join(", ")} }}`;
}

function resolve(from: string, request: string): string {
  const parts = from.split("/").slice(0, -1);
  for (const part of request.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The address of a file for an import written in another one. */
function relative(from: string, to: string): string {
  const folder = from.split("/").slice(0, -1);
  const target = to.split("/");
  while (folder.length > 0 && target.length > 1 && folder[0] === target[0]) {
    folder.shift();
    target.shift();
  }
  return (folder.length > 0 ? "../".repeat(folder.length) : "./") + target.join("/");
}

/**
 * One source file, with what the preview accepts and Vite does not: a style written as text, an
 * import of a renamed file, a stylesheet that is in another folder or missing.
 */
function convertSource(ts: typeof tsModule, path: string, code: string, files: Files, renamed: Map<string, string>) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, /\.ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  const edits: { start: number; end: number; text: string }[] = [];
  const packages = new Set<string>();
  const replace = (node: tsModule.Node, text: string) => edits.push({ start: node.getStart(source), end: node.getEnd(), text });

  const readImport = (specifier: tsModule.Expression, statement: tsModule.Node | null) => {
    if (!ts.isStringLiteral(specifier)) return;
    const name = specifier.text;
    if (!name.startsWith(".")) {
      const found = /^(?:@[\w.-]+\/)?[\w.-]+(?=\/|$)/.exec(name)?.[0];
      if (found && !name.includes(":")) packages.add(found);
      return;
    }
    const target = resolve(path, name);
    if (renamed.has(target)) return replace(specifier, JSON.stringify(relative(path, renamed.get(target)!)));
    if (!/\.s?css$/i.test(target) || files[target] !== undefined) return;
    const fileName = `/${target.split("/").pop()}`;
    const other = Object.keys(files).find((file) => `/${file}`.endsWith(fileName));
    if (other) replace(specifier, JSON.stringify(relative(path, other)));
    else if (statement && ts.isImportDeclaration(statement) && !statement.importClause) replace(statement, "");
  };

  const visit = (node: tsModule.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      readImport(node.moduleSpecifier, node);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0]) {
      readImport(node.arguments[0], null);
    } else if (ts.isJsxAttribute(node) && node.initializer && node.name.getText(source) === "style") {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      const isHtmlTag = /^[a-z]/.test(node.parent.parent.tagName.getText(source));
      if (isHtmlTag && value && ts.isStringLiteralLike(value)) replace(node.initializer, styleObject(value.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  let text = code;
  for (const { start, end, text: added } of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + added + text.slice(end);
  }
  return { text, packages };
}

/**
 * A React app as a Vite project that `npm run build` accepts and that a host such as Vercel
 * recognises. The model writes files for the preview, which needs neither a package.json nor an
 * index.html. On the server only: the compiler is too large for a browser.
 */
export async function toViteProject(files: Files, options: Options): Promise<Files> {
  const start = getPreviewEntry(files, options.entry);
  if (!start || !SCRIPT.test(start.entry)) return files;

  const kept = Object.entries(files).filter(([path]) => !REPLACED.test(path));
  // Vite reads JSX in .jsx and .tsx files only.
  const renamed = new Map(
    kept.flatMap(([path]) => (/\.js$/.test(path) && !path.startsWith("public/") && files[`${path}x`] === undefined ? [[path, `${path}x`] as const] : [])),
  );
  const { default: ts } = await import("typescript");
  const packages = new Set<string>();
  const project: Files = {};
  for (const [path, code] of kept) {
    if (!SCRIPT.test(path) || path.startsWith("public/")) {
      project[path] = code;
      continue;
    }
    const converted = convertSource(ts, path, code, files, renamed);
    converted.packages.forEach((name) => packages.add(name));
    project[renamed.get(path) ?? path] = converted.text;
  }

  let entry = renamed.get(start.entry) ?? start.entry;
  if (start.mount) {
    const app = entry;
    entry = "nirlo-main.jsx";
    project[entry] = `import { createElement } from "react";
import { createRoot } from "react-dom/client";
import App from ${JSON.stringify(`./${app}`)};

createRoot(document.getElementById("root")).render(createElement(App));
`;
  }

  const own = readPackageJson(files["package.json"]);
  const extra = [...packages]
    .filter((name) => !(name in REACT))
    .map((name) => [name, own.dependencies?.[name] ?? own.devDependencies?.[name] ?? "latest"]);
  const name = options.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  const packageJson = {
    name: name || "app",
    private: true,
    version: "0.1.0",
    type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    dependencies: { ...REACT, ...Object.fromEntries(extra) },
    devDependencies: TOOLS,
  };
  return {
    "package.json": `${JSON.stringify(packageJson, null, 2)}\n`,
    "vite.config.js": `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // The minifier stops the build on a small mistake that every browser reads over.
  build: { cssMinify: false },
});
`,
    ".npmrc": files[".npmrc"] ?? "legacy-peer-deps=true\n",
    "index.html": indexHtml(files, options, entry),
    ...project,
  };
}
