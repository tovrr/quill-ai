import JSZip from "jszip";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/builder/page-images-server", () => ({ extractPageImages: async (files: object) => ({ files, images: {} }) }));

import { POST } from "@/app/api/export/zip/route";
import { withInstallableNext } from "@/lib/builder/next-config";
import { toViteProject } from "@/lib/builder/vite-project";
import { exportArtifactAsZip } from "@/lib/export/client";
import { defaultPageColours, generatePreviewHtml } from "@/lib/react-preview-html";

const MAIN = `import { createRoot } from "react-dom/client";
import App from "./App.js";
import "./styles/app.css";
import "./missing.css";
createRoot(document.getElementById("root")).render(<App />);
`;
const APP = `import { FaStar } from "react-icons/fa";
export default () => <p style="color: red; background: url(data:image/png;base64,AA)"><FaStar style="kept" /></p>;
`;
const FILES = {
  "src/index.js": MAIN,
  "src/App.js": APP,
  "src/app.css": "p { margin: 0 }",
  "public/index.html": '<html lang="fr"><title>Ma page</title><meta name="description" content="d"><link rel="icon" href="%PUBLIC_URL%/x.ico"></html>',
  "public/_redirects": "/* /index.html 200",
  "tailwind.config.js": "module.exports = {}",
  "package.json": '{"scripts":{"build":"react-scripts build"},"dependencies":{"react-icons":"^5.0.0"}}',
};

describe("a React app that leaves Nirlo", () => {
  it("is a Vite project, with the files of the user", async () => {
    const files = await toViteProject(FILES, { title: 'Bob\'s "app"', entry: "src/index.js" });
    expect(Object.keys(files)).toEqual([
      "package.json", "vite.config.js", ".npmrc", "index.html", "src/index.jsx", "src/App.jsx", "src/app.css", "public/_redirects",
    ]);
    const pkg = JSON.parse(files["package.json"]);
    expect(pkg).toMatchObject({ name: "bob-s-app", scripts: { build: "vite build" }, dependencies: { "react-icons": "^5.0.0" } });
    expect(files["index.html"]).toContain('<script type="module" src="/src/index.jsx">');
    expect(files["index.html"]).toContain('<html lang="fr">');
    expect(files["index.html"]).toContain("<title>Ma page</title>");
    expect(files["index.html"]).toContain('<meta name="description" content="d">');
    expect(files["index.html"]).not.toContain("PUBLIC_URL");
  });

  it("reads what only the preview accepted", async () => {
    const files = await toViteProject(FILES, { title: "x" });
    expect(files["src/index.jsx"]).toContain('import App from "./App.jsx";');
    expect(files["src/index.jsx"]).toContain('import "./app.css";');
    expect(files["src/index.jsx"]).not.toContain("missing.css");
    expect(files["src/App.jsx"]).toContain('<p style={{ "color": "red", "background": "url(data:image/png;base64,AA)" }}>');
    expect(files["src/App.jsx"]).toContain('<FaStar style="kept" />');
  });

  const packageOf = async (files: Record<string, string>, pkg: object = {}) =>
    JSON.parse((await toViteProject({ ...files, "package.json": JSON.stringify(pkg) }, { title: "x" }))["package.json"]);
  const app = (imports: string) => ({ "App.jsx": `${imports}\nexport default () => <p />;` });

  it("keeps the packages that the project declares, except the tools that Vite replaces", async () => {
    const pkg = await packageOf(app('import { Line } from "recharts";'), {
      dependencies: { recharts: "^3.1.0", "react-is": "^19.0.0", react: "^18.0.0", "react-scripts": "5.0.1", tailwindcss: "^3.0.0" },
      devDependencies: { eslint: "^9.0.0" },
    });
    expect(pkg.dependencies).toEqual({ recharts: "^3.1.0", "react-is": "^19.0.0", react: "^19.0.0", "react-dom": "^19.0.0" });
    expect(Object.keys(pkg.devDependencies)).toEqual(["@vitejs/plugin-react", "vite"]);
  });

  it("lets npm install what a library asks for, next to React 19", async () => {
    const files = await toViteProject(app('import { Line } from "recharts";'), { title: "x" });
    expect(files[".npmrc"]).toBe("force=true\n");
    expect((await packageOf(app('import Button from "@mui/material/Button";'))).dependencies).toMatchObject({
      "@mui/material": "^7.0.0", "@emotion/react": "^11.14.0", "@emotion/styled": "^11.14.0",
    });
  });

  it("installs Sass for a .scss file, in the version of the project if it has one", async () => {
    const files = { ...app('import "./app.scss";'), "app.scss": "p { b { margin: 0 } }" };
    expect((await packageOf(files)).dependencies.sass).toBe("^1.80.0");
    expect((await packageOf(files, { devDependencies: { sass: "^1.70.0" } })).dependencies.sass).toBe("^1.70.0");
  });

  it("keeps Less for a .less file", async () => {
    const files = { ...app('import "./app.less";'), "app.less": "p { b { margin: 0 } }" };
    expect((await packageOf(files, { devDependencies: { less: "^4.2.0" } })).dependencies.less).toBe("^4.2.0");
  });

  it("never installs a name that the model may have invented", async () => {
    const pkg = await packageOf(app('import x from "client";\nimport y from "constructor";\nimport { motion } from "framer-motion";'));
    expect(pkg.dependencies).toEqual({ "framer-motion": "^12.0.0", react: "^19.0.0", "react-dom": "^19.0.0" });
  });

  it("renames App.js next to an App.jsx, which the preview reads first", async () => {
    const files = await toViteProject({ ...app('import Other from "./App.js";'), "App.js": "export default () => <b />;" }, { title: "x", entry: "App.jsx" });
    expect(files["App.jsx"]).toContain('from "./App.js.jsx"');
    expect(files["App.js.jsx"]).toBe("export default () => <b />;");
    expect(files["App.js"]).toBeUndefined();
  });

  it("starts an app that only exports itself", async () => {
    const files = await toViteProject({ "App.jsx": "export default () => <p />;" }, { title: "" });
    expect(files["nirlo-main.jsx"]).toContain('import App from "./App.jsx";');
    expect(files["index.html"]).toContain('src="/nirlo-main.jsx"');
  });

  // On a dark default, the inherited light text cannot be read on the white cards of an app.
  it("has the white page and black text of a browser, in the preview and in the ZIP", async () => {
    const files = { "App.jsx": "export default () => <p />;" };
    const project = await toViteProject(files, { title: "x" });
    for (const html of [generatePreviewHtml(files), project["index.html"]]) {
      expect(html).toMatch(/body \{[^}]*background: #fff; color: #000;/);
    }
  });

  it("keeps a dark page for an app that only has light text", async () => {
    const page = async (css: string) => {
      const files = { "App.jsx": 'import "./a.css";\nexport default () => <p />;', "a.css": css };
      const project = await toViteProject(files, { title: "x" });
      const colours = [generatePreviewHtml(files), project["index.html"]].map((html) => /body \{[^}]*background: (#\w+);/.exec(html)?.[1]);
      expect(colours[0]).toBe(colours[1]);
      return colours[0];
    };
    expect(await page("h1 { color: #fff }")).toBe("#0b0b13");
    expect(await page(".card { color: rgb(240, 240, 250); background-color: #222 }")).toBe("#0b0b13");
    for (const glass of ["rgba(255, 255, 255, 0.05)", "rgb(255 255 255 / 5%)", "#ffffff0d", "#fff1"]) {
      expect(await page(`h1 { color: #fff } .card { background: ${glass} }`)).toBe("#0b0b13");
    }
    expect(await page("h1 { color: white } .card { background: #fff }")).toBe("#fff");
    expect(await page("h1 { color: white } .card { background: rgba(255, 255, 255, 0.9) }")).toBe("#fff");
    expect(await page("h1 { color: #333 } button { color: white }")).toBe("#fff");
    expect(await page("p { border-color: #fff }")).toBe("#fff");
  });

  it("reads the colours of a long file quickly", () => {
    const gap = " ".repeat(200_000);
    const css = [`color:${gap}x`, `color${gap}x`, `background: rgb(${gap}x`, "color:".repeat(50_000), "background-color: ".repeat(20_000)].join("\n");
    const start = performance.now();
    defaultPageColours({ "a.css": css });
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("converts a long file quickly", async () => {
    const code = `import "./x.css";\n`.repeat(20_000) + `export default () => <>${'<p style="a: b" />'.repeat(20_000)}</>;`;
    // Its own work is measured, without the time limit: a busy machine makes it wait, not work.
    // The limit of an export, CONVERT_MS, is shorter and is not checked here.
    vi.resetModules();
    vi.doMock("@/lib/tools/time-limit", () => ({ withinTime: (_ms: number, work: () => unknown) => work() }));
    const { toViteProject: convert } = await import("@/lib/builder/vite-project");
    vi.doUnmock("@/lib/tools/time-limit");
    const start = process.cpuUsage();
    const files = await convert({ "App.jsx": code }, { title: "x" });
    const { user, system } = process.cpuUsage(start);
    expect((user + system) / 1000).toBeLessThan(3000);
    expect(files["App.jsx"]).toContain('<p style={{ "a": "b" }} /><p');
  }, 20_000);

  it("stays as it is without a file to start", async () => {
    const files = { "README.md": "x" };
    expect(await toViteProject(files, { title: "x" })).toEqual(files);
  });
});

describe("a Next.js project that leaves Nirlo", () => {
  it("can be installed, with the types that its build needs", () => {
    const files = withInstallableNext<string>({ "app/page.tsx": "1", "package.json": '{"dependencies":{"next":"14.2.5","react":"^18"}}' });
    expect(files[".npmrc"]).toBe("legacy-peer-deps=true\n");
    expect(JSON.parse(files["package.json"]).devDependencies).toEqual({ typescript: "^5", "@types/node": "^22", "@types/react": "^18" });
  });

  it("keeps its own settings", () => {
    const files = { "app/page.jsx": "1", ".npmrc": "a=b", "package.json": '{"dependencies":{"next":"16"}}' };
    expect(withInstallableNext<string>(files)).toEqual(files);
  });
});

describe("the ZIP", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("carries the entry and the Tailwind CSS that the browser made", async () => {
    let zip: Blob | undefined;
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      const response = await POST(new NextRequest(`http://localhost${url}`, { method: "POST", body: init.body }));
      zip = await response.clone().blob();
      return response;
    });
    vi.stubGlobal("document", { createElement: () => ({ click: vi.fn() }), body: { appendChild: vi.fn(), removeChild: vi.fn() } });
    const files = { "src/Start.jsx": 'export default () => <p className="text-red-500">x</p>;', "src/index.css": "@tailwind utilities;" };
    await exportArtifactAsZip({ artifactType: "react-app", artifactTitle: "x", files, entry: "src/Start.jsx" });
    const { files: inside } = await JSZip.loadAsync(await zip!.arrayBuffer());
    expect(await inside["index.html"].async("string")).toContain(".text-red-500");
    expect(await inside["nirlo-main.jsx"].async("string")).toContain('"./src/Start.jsx"');
  });
});
