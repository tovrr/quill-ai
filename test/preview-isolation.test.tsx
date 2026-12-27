import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET } from "@/app/api/preview/frame/route";
import { GET as GET_SHELL } from "@/app/api/preview/shell/route";
import { generatePreviewHtml } from "@/lib/react-preview-html";
import { PreviewFrame } from "@/components/agent/PreviewFrame";

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );
}

describe("isolated preview of generated pages", () => {
  it("embeds the shell, never the frame itself, without srcdoc (which inherits the site's CSP)", () => {
    const markup = renderToStaticMarkup(createElement(PreviewFrame, { html: "<h1>Hi</h1>", title: "Page preview" }));
    expect(markup).toContain('src="/api/preview/shell"');
    expect(markup).not.toMatch(/srcdoc|preview\/frame/i);
  });

  it("serves a shell that holds the frame with allow-scripts only, and may only embed the site", async () => {
    const response = GET_SHELL();
    const html = await response.text();
    expect(html.match(/<iframe[^>]*>/g)).toEqual([
      '<iframe src="/api/preview/frame" sandbox="allow-scripts" title="Preview">',
    ]);
    const csp = directives(response.headers.get("content-security-policy") ?? "");
    expect(csp.get("frame-src")).toEqual(["'self'"]);
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("serves a frame whose policy runs inline scripts but blocks the network, forms and the site's origin", () => {
    const csp = directives(GET().headers.get("content-security-policy") ?? "");
    expect(csp.get("sandbox")).toEqual(["allow-scripts"]);
    expect(csp.get("script-src")).toContain("'unsafe-inline'");
    expect(csp.get("script-src")).not.toContain("'self'");
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("connect-src")).toEqual(["'none'"]);
    expect(csp.get("img-src")).toEqual(["data:", "blob:"]);
    expect(csp.get("media-src")).toEqual(["data:", "blob:"]);
    expect(csp.get("form-action")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("generates a React preview whose own script has no syntax error", () => {
    const html = generatePreviewHtml({ "App.js": "export default 1" }, "App.js");
    const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const AsyncFunction = (async () => {}).constructor as new (code: string) => unknown;
    expect(script).toContain("toModuleUrl");
    // No static import or export in it, so it parses as the body of an async function.
    expect(() => new AsyncFunction(script)).not.toThrow();
  });

  it("links a React file to the local files it imports, stylesheets included", async () => {
    const files = {
      "src/index.js": 'import App from "./App";\nApp();',
      "src/App.js": 'import React from "react";\nimport "./App.css";\nexport default () => React;',
      "src/App.css": "h1 { color: red }",
    };
    const script = generatePreviewHtml(files, "src/index.js").match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const modules: string[] = [];
    const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
    const run = new AsyncFunction("document", "window", "Babel", "Blob", "URL", script.replace("await import(entryUrl)", "{}"));
    await run(
      { getElementById: () => ({ style: {} }) },
      { addEventListener: () => {} },
      { transform: (code: string) => ({ code }) },
      class {
        constructor(public parts: string[]) {}
      },
      { createObjectURL: (blob: { parts: string[] }) => `blob:${modules.push(blob.parts[0]) - 1}` },
    );
    expect(modules).toHaveLength(3);
    expect(modules[1]).toContain('import React from "react"');
    expect(modules[1]).toContain('import "blob:0"');
    expect(modules[2]).toContain('from "blob:1"');
  });

  const settings = (files: Record<string, string>, entry?: string) => {
    const html = generatePreviewHtml(files, entry);
    return [/const entry = (.*);/.exec(html)?.[1], /if \((true|false) && typeof app/.exec(html)?.[1]];
  };
  const APP = "export default function App() { return <p>Hi</p>; }";
  const INDEX = 'import App from "./App";\ncreateRoot(document.getElementById("root")).render(<App />);';

  it("runs the file that starts the app, or shows the app itself when none does", () => {
    expect(settings({ "src/App.js": APP, "src/index.js": INDEX }, "src/index.js")).toEqual(['"src/index.js"', "false"]);
    expect(settings({ "src/App.js": APP, "src/index.js": INDEX }, "src/App.js")).toEqual(['"src/index.js"', "false"]);
    expect(settings({ "src/App.js": APP, "README.md": "createRoot" }, "src/App.js")).toEqual(['"src/App.js"', "true"]);
    expect(settings({})).toEqual(['""', "false"]);
  });

  it("finds a stylesheet that is in another folder, and does without a missing one", async () => {
    const files = { "src/index.js": 'import "./index.css";\nimport "./gone.css";\ncreateRoot();', "index.css": "h1 { color: red }" };
    const script = generatePreviewHtml(files, "src/index.js").match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const parts: string[] = [];
    const errorEl = { style: {}, textContent: "" };
    const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
    await new AsyncFunction("document", "window", "Babel", "Blob", "URL", script.replace("await import(entryUrl)", "{}"))(
      { getElementById: () => errorEl },
      { addEventListener: () => {} },
      { transform: (code: string) => ({ code }) },
      class {
        constructor([text]: string[]) {
          parts.push(text);
        }
      },
      { createObjectURL: () => "blob:x" },
    );
    expect(errorEl.textContent).toBe("");
    expect(parts[0]).toContain('const css = "h1 { color: red }"');
    expect(parts[1]).toContain('const css = ""');
  });
});
