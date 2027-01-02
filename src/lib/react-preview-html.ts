import { PREVIEW_ERROR_MESSAGE } from "@/lib/preview-isolation";

/**
 * Generates a self-contained HTML preview document for a React artifact bundle.
 *
 * The returned HTML runs in the isolated preview frame (PreviewFrame.tsx), whose own
 * Content-Security-Policy (preview-isolation.ts) allows Babel standalone from unpkg.com and
 * ES-module imports from esm.sh.
 *
 * Babel has an exact version, and it is a 7: version 8 keeps an imported type that is not marked
 * `type`, and the app then stops on "does not provide an export named". React keeps its major only:
 * react-dom on esm.sh asks for `react` by range, and an exact one here could load React twice.
 */

function getBundleEntry(files: Record<string, string>, preferred?: string): string | null {
  if (preferred && files[preferred]) return preferred;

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

  const firstSource = Object.keys(files).find((k) => /(^|\/)(main|index|app)\.(tsx|ts|jsx|js)$/i.test(k));
  if (firstSource) return firstSource;

  const fallbackSource = Object.keys(files).find((k) => /\.(tsx|ts|jsx|js)$/i.test(k));
  return fallbackSource ?? null;
}

/** The model imports uuid whatever the instructions say: the preview has its own, made by the browser. Every version is a random one: a v7 is not in the order of time here. */
const UUID_MODULE = [
  "const v4 = () => crypto.randomUUID();",
  "const validate = (id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);",
  "export { v4, v4 as v1, v4 as v7, validate };",
].join("\n");

const MOUNTS = /\b(?:createRoot|hydrateRoot)\b/;

/** The file to run, and whether it only exports the app: the preview then shows its default export. */
export function getPreviewEntry(files: Record<string, string>, preferred?: string): { entry: string; mount: boolean } | null {
  const entry = getBundleEntry(files, preferred);
  if (!entry || MOUNTS.test(files[entry])) return entry ? { entry, mount: false } : null;
  // The model named App.js as the entry although index.js starts the app.
  const starter = Object.keys(files).find((path) => /\.[jt]sx?$/.test(path) && MOUNTS.test(files[path]));
  return starter ? { entry: starter, mount: false } : { entry, mount: true };
}

const COLOURS = /(background(?:-?color)?|(?<![\w-])color)["']?\s{0,9}:\s{0,9}(?:["'`]\s{0,9})?(#[0-9a-f]{3,8}\b|rgba?\([^)]{1,60}\)|white|black)/gi;

/** Whether a colour is light, or null for one that is almost transparent: what is behind it shows. */
function isLight(colour: string): boolean | null {
  if (colour === "white" || colour === "black") return colour === "white";
  const hex = colour.slice(1);
  const [red, green, blue, alpha = 1] = colour.startsWith("#")
    ? (hex.length < 6 ? [...hex].map((digit) => digit + digit) : (hex.match(/../g) ?? [])).map((pair, at) => parseInt(pair, 16) / (at === 3 ? 255 : 1))
    : (colour.match(/[\d.]+%?/g) ?? []).map((part, at) => parseFloat(part) * (part.endsWith("%") ? (at === 3 ? 0.01 : 2.55) : 1));
  return alpha < 0.5 ? null : 0.299 * red + 0.587 * green + 0.114 * blue > 150;
}

/**
 * The colours of a page whose app sets none: those of a browser. Dark for an app that only has light
 * text and no light background: it was made on a dark page, and its text would vanish on a white one.
 */
export function defaultPageColours(files: Record<string, string>): string {
  const found = Object.entries(files)
    .filter(([path]) => /\.(?:[jt]sx?|s?css)$/i.test(path))
    .flatMap(([, code]) => [...code.slice(0, 200_000).matchAll(COLOURS)])
    .map(([, property, colour]) => ({ isText: /^color$/i.test(property), light: isLight(colour.toLowerCase()) }));
  const has = (isText: boolean, light: boolean) => found.some((one) => one.isText === isText && one.light === light);
  return has(true, true) && !has(true, false) && !has(false, true)
    ? "background: #0b0b13; color: #e7e7f0;"
    : "background: #fff; color: #000;";
}

/**
 * Embed a JS value as JSON inside a <script> block without the risk of
 * "</script>" appearing in the literal and breaking the HTML parser.
 */
function toEmbeddedJson(value: unknown): string {
  return JSON.stringify(value).replace(/<\//g, "<\\/");
}

export function generatePreviewHtml(
  files: Record<string, string>,
  entry?: string,
): string {
  const resolvedEntry = getPreviewEntry(files, entry);
  const filesJson = toEmbeddedJson(files);
  const entryJson = toEmbeddedJson(resolvedEntry?.entry ?? "");

  return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>React Preview</title>
    <script src="https://unpkg.com/@babel/standalone@7.29.21/babel.min.js"></script>
    <script type="importmap">
      {
        "imports": {
          "react": "https://esm.sh/react@19",
          "react-dom": "https://esm.sh/react-dom@19",
          "react-dom/client": "https://esm.sh/react-dom@19/client",
          "react/jsx-runtime": "https://esm.sh/react@19/jsx-runtime"
        }
      }
    </script>
    <style>
      html, body, #root { height: 100%; margin: 0; }
      /* No app to show: the message below would be out of sight. */
      #root:empty { height: 0; }
      body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; ${defaultPageColours(files)} }
      .preview-error { padding: 12px 14px; margin: 10px; border-radius: 10px; border: 1px solid rgba(239,68,68,0.4); background: #22111a; color: #f7b0b0; font-size: 12px; white-space: pre-wrap; font-family: monospace; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <div id="preview-error" class="preview-error" style="display:none"></div>
    <script type="module">
      const files = ${filesJson};
      const entry = ${entryJson};

      const errorEl = document.getElementById("preview-error");
      const showError = (message) => {
        if (!errorEl) return;
        errorEl.style.display = "block";
        errorEl.textContent = message;
      };

      window.addEventListener("error", (event) => {
        showError("Runtime error: " + (event.error?.message || event.message || "Unknown error"));
      });
      window.addEventListener("unhandledrejection", (event) => {
        showError("Unhandled rejection: " + (event.reason?.message || String(event.reason)));
      });

      // An error caught below never reaches the listeners of the frame (preview-isolation.ts).
      const showCaughtError = async (message) => {
        showError(message);
        // Without Babel or React, the network failed, not the app: there is nothing to correct in it.
        const loaded = typeof Babel !== "undefined" && (await Promise.all([import("react"), import("react-dom/client"), import("react/jsx-runtime")]).then(() => true, () => false));
        if (!loaded) return;
        window.parent.postMessage({ type: "${PREVIEW_ERROR_MESSAGE}", error: message.slice(0, 2000) }, location.origin);
      };

      const moduleUrlCache = new Map();
      const uuidUrl = () => {
        if (!moduleUrlCache.has("uuid")) moduleUrlCache.set("uuid", URL.createObjectURL(new Blob([${toEmbeddedJson(UUID_MODULE)}], { type: "text/javascript" })));
        return moduleUrlCache.get("uuid");
      };

      const dirname = (path) => {
        const idx = path.lastIndexOf("/");
        return idx >= 0 ? path.slice(0, idx) : "";
      };

      const normalize = (path) =>
        path
          .replace(/\\\\/g, "/")
          .replace(/\\/\\.\\//g, "/")
          .replace(/^\\.\\//,  "")
          .replace(/\\/+/g, "/");

      const resolveRelative = (fromPath, request) => {
        if (!request.startsWith(".")) return request;
        const fromDir = dirname(fromPath).split("/").filter(Boolean);
        const reqParts = request.split("/");
        for (const part of reqParts) {
          if (!part || part === ".") continue;
          if (part === "..") fromDir.pop();
          else fromDir.push(part);
        }
        return normalize(fromDir.join("/"));
      };

      const resolveFile = (fromPath, request) => {
        const resolved = resolveRelative(fromPath, request);
        if (!request.startsWith(".")) return request;
        if (files[resolved]) return resolved;
        for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
          if (files[resolved + ext]) return resolved + ext;
        }
        for (const suffix of ["/index.tsx", "/index.ts", "/index.jsx", "/index.js"]) {
          if (files[resolved + suffix]) return resolved + suffix;
        }
        return resolved;
      };

      const rewriteImports = (code, fromPath) => {
        const rewriteSpecifier = (spec) => {
          if (spec === "uuid") return uuidUrl();
          if (!spec.startsWith(".")) return spec;
          return toModuleUrl(resolveFile(fromPath, spec));
        };
        code = code.replace(/(import\\s+[\\s\\S]*?from\\s*['"])([^'"]+)(['"])/g, (_, a, spec, c) => a + rewriteSpecifier(spec) + c);
        code = code.replace(/(export\\s+[\\s\\S]*?from\\s*['"])([^'"]+)(['"])/g, (_, a, spec, c) => a + rewriteSpecifier(spec) + c);
        // Side-effect imports, such as import "./App.css".
        code = code.replace(/(import\\s*['"])([^'"]+)(['"])/g, (_, a, spec, c) => a + rewriteSpecifier(spec) + c);
        code = code.replace(/(import\\(\\s*['"])([^'"]+)(['"]\\s*\\))/g,         (_, a, spec, c) => a + rewriteSpecifier(spec) + c);
        return code;
      };

      // On an HTML tag, JSX takes an object: React stops the whole app on style="color: red".
      const styleStrings = ({ types: t }) => ({
        visitor: {
          JSXAttribute({ node, parent }) {
            if (node.name.name !== "style" || !/^[a-z]/.test(parent.name.name ?? "")) return;
            const value = t.isJSXExpressionContainer(node.value) ? node.value.expression : node.value;
            const text = t.isTemplateLiteral(value) && value.quasis.length === 1 ? value.quasis[0].value.cooked : t.isStringLiteral(value) ? value.value : null;
            if (text === null) return;
            // A semicolon inside url(data:image/png;base64,...) does not end the rule.
            const parts = [];
            let open = false;
            for (const part of text.split(";")) {
              if (open) parts[parts.length - 1].push(part);
              else parts.push([part]);
              if (/[()]/.test(part)) open = part.lastIndexOf("(") > part.lastIndexOf(")");
            }
            const rules = parts.map((part) => part.join(";")).flatMap((rule) => {
              const colon = rule.indexOf(":");
              if (colon < 1) return [];
              const name = rule.slice(0, colon).trim();
              const key = name.startsWith("--") ? name : name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
              return [t.objectProperty(t.stringLiteral(key), t.stringLiteral(rule.slice(colon + 1).trim()))];
            });
            node.value = t.jsxExpressionContainer(t.objectExpression(rules));
          },
        },
      });

      // A stylesheet in another folder than the import says is found by its name; without it, the app still shows.
      const stylesheet = (filePath) => {
        const name = "/" + filePath.split("/").pop();
        return files[Object.keys(files).find((path) => ("/" + path).endsWith(name))] ?? "";
      };

      const toModuleUrl = (filePath) => {
        if (moduleUrlCache.has(filePath)) return moduleUrlCache.get(filePath);
        const source = files[filePath] ?? (/\\.(css|scss)$/i.test(filePath) ? stylesheet(filePath) : undefined);
        if (typeof source !== "string") throw new Error("Missing module: " + filePath);

        if (/\\.(css|scss)$/i.test(filePath)) {
          const cssText = JSON.stringify(source);
          const cssModule = [
            "const css = " + cssText + ";",
            "const style = document.createElement('style');",
            "style.setAttribute('data-quill-preview-style', '1');",
            "style.textContent = css;",
            "document.head.appendChild(style);",
            "export default css;",
          ].join("\\n");

          const cssBlob = new Blob([cssModule], { type: "text/javascript" });
          const cssUrl = URL.createObjectURL(cssBlob);
          moduleUrlCache.set(filePath, cssUrl);
          return cssUrl;
        }

        const transformed = Babel.transform(source, {
          sourceType: "module",
          presets: ["typescript", ["react", { runtime: "automatic" }]],
          plugins: [styleStrings],
          filename: filePath,
        }).code;
        const rewritten = rewriteImports(transformed, filePath);
        const blob = new Blob([rewritten], { type: "text/javascript" });
        const url = URL.createObjectURL(blob);
        moduleUrlCache.set(filePath, url);
        return url;
      };

      if (!entry) {
        showCaughtError("No entry file found in the React artifact. Expected one of: src/main.tsx, src/index.tsx, App.tsx");
      } else {
        try {
          const entryUrl = toModuleUrl(entry);
          const elements = document.body.childElementCount;
          const app = (await import(entryUrl)).default;
          const root = document.getElementById("root");
          // React itself names the mistake when there is no app, and the file drew nothing on its own.
          if (${resolvedEntry?.mount ?? false} && !root.hasChildNodes() && (app || document.body.childElementCount === elements)) {
            const [{ createElement }, { createRoot }] = await Promise.all([import("react"), import("react-dom/client")]);
            createRoot(root).render(createElement(app));
          }
        } catch (err) {
          showCaughtError("Preview error: " + (err instanceof Error ? err.message : String(err)));
        }
      }
    </script>
  </body>
</html>`;
}
