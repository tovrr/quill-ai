import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { createElement, memo } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET } from "@/app/api/preview/frame/route";
import { GET as GET_SHELL } from "@/app/api/preview/shell/route";
import { generatePreviewHtml } from "@/lib/react-preview-html";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { PREVIEW_ERROR_MESSAGE } from "@/lib/preview-isolation";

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

  it("loads each script of a React preview from an allowed host, with its version in the address", () => {
    const html = generatePreviewHtml({ "App.js": "export default 1" }, "App.js");
    const addresses = html.match(/https?:\/\/[^"'\s<>]+/g) ?? [];
    const allowed = directives(GET().headers.get("content-security-policy") ?? "").get("script-src");
    expect(addresses).toHaveLength(5);
    for (const address of addresses) {
      expect(allowed).toContain(new URL(address).origin);
      // Without a version, the app gets the next major the day it comes out.
      expect(address).toMatch(/^https:\/\/[^/]+\/(?:@[\w.-]+\/)?[\w.-]+@\d/);
    }
    // Babel 8 keeps the imported types that are not marked `type`: exact version, and a 7.
    expect(addresses.filter((address) => address.includes("babel"))).toEqual([
      expect.stringMatching(/^https:\/\/unpkg\.com\/@babel\/standalone@7\.\d+\.\d+\/babel\.min\.js$/),
    ]);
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
      "src/App.js": 'import React from "react";\nimport "./App.css";\nimport { v4 } from "uuid";\nexport default () => React;',
      "src/App.css": "h1 { color: red }",
    };
    const script = generatePreviewHtml(files, "src/index.js").match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const modules: string[] = [];
    const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
    const run = new AsyncFunction("document", "window", "location", "Babel", "Blob", "URL", script.replace("await import(entryUrl)", "{}").replace(/import\((?=")/g, "Promise.resolve("));
    const postMessage = vi.fn();
    await run(
      { getElementById: () => ({ style: {} }), body: {} },
      { addEventListener: () => {}, parent: { postMessage } },
      { origin: "https://nirlo.app" },
      { transform: (code: string) => ({ code }) },
      class {
        constructor(public parts: string[]) {}
      },
      { createObjectURL: (blob: { parts: string[] }) => `blob:${modules.push(blob.parts[0]) - 1}` },
    );
    expect(modules).toHaveLength(4);
    expect(modules.find((code) => code.includes("v4 as v1"))).toContain("crypto.randomUUID()");
    // The validator refuses any other name (PREVIEW_UUID).
    expect(modules.join()).toContain("export { v4, v4 as v1, v4 as v7, validate };");
    const app = modules.findIndex((code) => code.includes('import React from "react"'));
    expect(modules[app]).toMatch(/import \{ v4 \} from "blob:[01]"/);
    expect(modules[app]).toMatch(/import "blob:[01]"/);
    expect(modules[3]).toContain(`from "blob:${app}"`);
    // The app cannot start here (there is no page), and the user's app is told so.
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalled());
    expect(postMessage.mock.calls[0][0]).toMatchObject({ type: PREVIEW_ERROR_MESSAGE, error: expect.stringMatching(/^Preview error: /) });
  });

  const settings = (files: Record<string, string>, entry?: string) => {
    const html = generatePreviewHtml(files, entry);
    return [/const entry = (.*);/.exec(html)?.[1], /if \((true|false) && !root/.exec(html)?.[1]];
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
      { getElementById: () => errorEl, body: {} },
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

  /** Runs the script of the preview with the real Babel. `modules` answers its `import(...)`. */
  const runPreview = async (files: Record<string, string>, modules: Record<string, unknown> = {}, drawn: { root?: boolean; body?: boolean } = {}) => {
    const load = createRequire(import.meta.url);
    const babel = load("next/dist/compiled/babel/core");
    const presets: Record<string, unknown> = {
      typescript: load("next/dist/compiled/babel/preset-typescript"),
      react: load("next/dist/compiled/babel/preset-react"),
    };
    type Options = { presets: (string | [string, object])[] };
    const Babel = {
      transform: (code: string, options: Options) =>
        babel.transformSync(code, {
          ...options,
          configFile: false,
          babelrc: false,
          presets: options.presets.map((preset) => (typeof preset === "string" ? presets[preset] : [presets[preset[0]], preset[1]])),
        }),
    };
    const code: string[] = [];
    const rendered: { type: unknown }[] = [];
    const errorEl = { style: {}, textContent: "", hasChildNodes: () => drawn.root === true };
    const body = { childElementCount: 3 };
    const script = generatePreviewHtml(files).match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
    await new AsyncFunction("document", "window", "Babel", "Blob", "URL", "load", script.replace(/\bimport\(/g, "load("))(
      { getElementById: () => errorEl, body },
      { addEventListener: () => {} },
      Babel,
      class {
        constructor([text]: string[]) {
          code.push(text);
        }
      },
      { createObjectURL: () => "blob:x" },
      async (name: string) => {
        if (name === "blob:x" && drawn.body) body.childElementCount += 1;
        return {
          react: { createElement },
          "react-dom/client": { createRoot: () => ({ render: (element: { type: unknown }) => rendered.push(element) }) },
          "blob:x": modules,
        }[name];
      },
    );
    return { code: code.join("\n"), rendered, error: errorEl.textContent };
  };

  it("reads a style written as text on an HTML tag, and leaves the prop of a component", async () => {
    const { code, error } = await runPreview({
      "App.jsx": `export default () => <main>
  <p style="color: red; background-color: #fff; --gap: 1px; background-image: url(data:image/png;base64,AA==); width: calc(1px + 2px); height: 5px">1</p>
  <p style={"margin-top: 2px"}>2</p>
  <p style={\`padding-left: 3px\`}>3</p>
  <p style={{ top: 4 }}>4</p>
  <Badge style="primary" /><Ui.Badge style="ghost" />
</main>;`,
    });
    expect(error).toBe("");
    for (const text of ['"color": "red"', '"backgroundColor": "#fff"', '"--gap": "1px"', '"url(data:image/png;base64,AA==)"', '"width": "calc(1px + 2px)"', '"height": "5px"', '"marginTop": "2px"', '"paddingLeft": "3px"', "top: 4", 'style: "primary"', 'style: "ghost"']) {
      expect(code).toContain(text);
    }
  });

  it("shows the default export of the entry, wrapped by React.memo or not", async () => {
    const App = () => null;
    const Memo = memo(App);
    for (const app of [App, Memo]) {
      const { rendered } = await runPreview({ "App.js": APP }, { default: app });
      expect(rendered.map((element) => element.type)).toEqual([app]);
    }
  });

  it("lets React name the mistake when nothing is exported, unless the file filled the page itself", async () => {
    expect((await runPreview({ "App.js": "const App = 1;" })).rendered).toHaveLength(1);
    expect((await runPreview({ "App.js": "start();" }, {}, { root: true })).rendered).toHaveLength(0);
    expect((await runPreview({ "App.js": "start();" }, {}, { body: true })).rendered).toHaveLength(0);
    expect((await runPreview({ "App.js": APP }, { default: () => null }, { body: true })).rendered).toHaveLength(1);
    expect((await runPreview({ "index.js": "createRoot(root);" })).rendered).toHaveLength(0);
  });
});
