import type tsModule from "typescript";
import { readPackageJson } from "@/lib/builder/next-config";
import { defaultPageColours, getPreviewEntry } from "@/lib/react-preview-html";
import { withinTime } from "@/lib/tools/time-limit";

type Files = Record<string, string>;
type Options = { title: string; entry?: string; styles?: { head: string; body: string } };

const CONVERT_MS = 1_000;

/** The preview runs React 19, whatever the project says (react-preview-html.ts). */
const REACT = { react: "^19.0.0", "react-dom": "^19.0.0" };
const TOOLS = { "@vitejs/plugin-react": "^6.4.0", vite: "^8.4.6" };

/**
 * Settings of other build tools, or for packages that the project does not install: the preview
 * ignores them, and one of them is enough to stop a build. The Tailwind CSS is already made.
 */
const REPLACED =
  /^(?:(?:public\/|src\/)?index\.html|(?:src\/)?package\.json|package-lock\.json|tsconfig(?:\.\w+)?\.json|\.babelrc|(?:.*\/)?(?:vite|craco|postcss|tailwind|babel|webpack)\.config\.\w+)$/;

/** Their packages: of no use here, and some refuse to be installed next to Vite. */
const BUILD_TOOLS =
  /^(?:react-scripts|vite|tailwindcss|autoprefixer|typescript|webpack|eslint|postcss|(?:webpack|eslint|postcss|babel)-.*|@(?:craco|vitejs|tailwindcss|babel|types|eslint|testing-library)\/.*)$/;

/**
 * What the model often imports without declaring it. Any other name stays out: it may be invented,
 * and someone else may own it on npm. The build then stops and names it.
 */
const KNOWN: Record<string, string> = {
  "@emotion/react": "^11.14.0",
  "@emotion/styled": "^11.14.0",
  "@heroicons/react": "^2.2.0",
  "@mui/icons-material": "^7.0.0",
  "@mui/material": "^7.0.0",
  axios: "^1.7.0",
  "chart.js": "^4.4.0",
  clsx: "^2.1.0",
  "date-fns": "^4.1.0",
  "framer-motion": "^12.0.0",
  "lucide-react": "^0.500.0",
  "prop-types": "^15.8.0",
  "react-beautiful-dnd": "^13.1.1",
  "react-chartjs-2": "^5.3.0",
  "react-dnd": "^16.0.1",
  "react-dnd-html5-backend": "^16.0.1",
  "react-icons": "^5.5.0",
  "react-router": "^7.0.0",
  "react-router-dom": "^7.0.0",
  recharts: "^3.0.0",
  sass: "^1.80.0",
  "styled-components": "^6.1.0",
  uuid: "^11.0.0",
  zustand: "^5.0.0",
};

const SCRIPT = /\.[jt]sx?$/;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function indexHtml(files: Files, { title, styles }: Options, entry: string): string {
  const own = (files["index.html"] ?? files["public/index.html"] ?? files["src/index.html"] ?? "").slice(0, 200_000);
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
      body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; ${defaultPageColours(files)} }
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
  const source = ts.createSourceFile(path, code, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }, true, /\.ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  const edits: { start: number; end: number; text: string }[] = [];
  const packages = new Set<string>();
  const paths = Object.keys(files);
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
    const other = paths.find((file) => `/${file}`.endsWith(fileName));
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

  const pieces: string[] = [];
  let from = 0;
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    pieces.push(code.slice(from, start), text);
    from = end;
  }
  return { text: pieces.join("") + code.slice(from), packages };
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
    kept.flatMap(([path]) =>
      /\.js$/.test(path) && !path.startsWith("public/") ? [[path, files[`${path}x`] === undefined ? `${path}x` : `${path}.jsx`] as const] : [],
    ),
  );
  const { default: ts } = await import("typescript");
  const packages = new Set<string>();
  const project: Files = {};
  withinTime(CONVERT_MS, () => {
    for (const [path, code] of kept) {
      if (!SCRIPT.test(path) || path.startsWith("public/")) {
        project[path] = code;
        continue;
      }
      const converted = convertSource(ts, path, code, files, renamed);
      converted.packages.forEach((name) => packages.add(name));
      project[renamed.get(path) ?? path] = converted.text;
    }
  });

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
  const declared = { ...own.devDependencies, ...own.dependencies };
  const extra = Object.fromEntries(Object.entries(own.dependencies ?? {}).filter(([name]) => !BUILD_TOOLS.test(name)));
  const need = (name: string) => {
    const version = declared[name] ?? KNOWN[name];
    if (typeof version === "string") extra[name] = version;
  };
  packages.forEach(need);
  const hasFile = (ending: RegExp) => kept.some(([path]) => ending.test(path));
  if (hasFile(/\.s[ac]ss$/i) && !extra["sass-embedded"]) need("sass");
  if (hasFile(/\.less$/i)) need("less");
  if (hasFile(/\.styl(?:us)?$/i)) need("stylus");
  // Material UI needs them and lets npm leave them out.
  if (extra["@mui/material"]) ["@emotion/react", "@emotion/styled"].forEach(need);
  const name = options.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  const packageJson = {
    name: name || "app",
    private: true,
    version: "0.1.0",
    type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    dependencies: { ...extra, ...REACT },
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
    // Installs what a library asks for, and keeps React 19 when the library asks for an older one.
    ".npmrc": files[".npmrc"] ?? "force=true\n",
    "index.html": indexHtml(files, options, entry),
    ...project,
  };
}
