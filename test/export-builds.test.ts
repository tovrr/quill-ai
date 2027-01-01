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
import { generatePreviewHtml } from "@/lib/react-preview-html";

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
