import JSZip from "jszip";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => ({ user: { id: "u" } }) } } }));
vi.mock("@/lib/data/db-helpers", () => ({
  getGithubConnectionByUserId: async () => ({ accessToken: "t" }),
  getGithubRepoSelectionsByUserId: async () => [{ repoId: "r", repoFullName: "a/b", defaultBranch: "main" }],
}));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/builder/page-images-server", () => ({ extractPageImages: async (files: object) => ({ files, images: {} }) }));
vi.mock("@/lib/integrations/github-app", () => ({ publishFilesAsPullRequest: mocks.publish }));

import { POST as exportZip } from "@/app/api/export/zip/route";
import { POST as publish } from "@/app/api/github/publish/route";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { withReadableNextConfig, withTypeErrorsAllowed } from "@/lib/builder/next-config";
import { fetchSetupScript } from "@/lib/export/client";
import { generatePreviewHtml } from "@/lib/react-preview-html";

const packageJson = (next: string) => JSON.stringify({ dependencies: { next } });
const CONFIG = `import type { NextConfig } from "next";

// Kept.
const config: NextConfig = { env: { KEPT: "yes" }, images: { domains: ["a.com"] } };

export default config;
`;
const FILES = { "app/page.tsx": "1", "next.config.ts": CONFIG, "package.json": packageJson("^14.2.3") };
const TYPE_ERRORS_ALLOWED = "typescript: { ignoreBuildErrors: true }";
const request = (body: object) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

describe("withReadableNextConfig", () => {
  it("gives Next.js 14 the same settings as JavaScript, in the same place", async () => {
    const files = await withReadableNextConfig<string>(FILES);
    expect(Object.keys(files)).toEqual(["app/page.tsx", "next.config.mjs", "package.json"]);
    expect(files["next.config.mjs"]).toBe(
      '// Kept.\nconst config = { env: { KEPT: "yes" }, images: { domains: ["a.com"] } };\nexport default config;\n',
    );
  });

  it("gives a CommonJS config the name that Node reads as CommonJS", async () => {
    const files = await withReadableNextConfig<string>({ ...FILES, "next.config.ts": "module.exports = { a: 1 };" });
    expect(files["next.config.js"]).toBe("module.exports = { a: 1 };\n");
    expect(files["next.config.mjs"]).toBeUndefined();
  });

  it.each<[string, Record<string, string>]>([
    ["Next.js 15", { "next.config.ts": CONFIG, "package.json": packageJson("^15.0.0") }],
    ["the latest Next.js", { "next.config.ts": CONFIG, "package.json": packageJson("latest") }],
    ["a project without package.json", { "next.config.ts": CONFIG }],
    ["a broken package.json", { "next.config.ts": CONFIG, "package.json": "{" }],
    ["a JavaScript config", { "next.config.js": "module.exports = {}", "package.json": packageJson("14") }],
    ["two configs", { "next.config.ts": CONFIG, "next.config.mjs": "export default {}", "package.json": packageJson("14") }],
    ["a config in a folder", { "docs/next.config.ts": CONFIG, "package.json": packageJson("14") }],
  ])("changes nothing for %s", async (_name, files) => {
    expect(await withReadableNextConfig<string>(files)).toEqual(files);
  });
});

describe("a Next.js 14 project that leaves Nirlo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("starts from the ZIP", async () => {
    const response = await exportZip(request({ artifactType: "nextjs-bundle", artifactTitle: "x", files: FILES }));
    const { files } = await JSZip.loadAsync(await response.arrayBuffer());
    expect(files["next.config.ts"]).toBeUndefined();
    const config = await files["next.config.mjs"].async("string");
    expect(config).toContain('KEPT: "yes"');
    expect(config).toContain(TYPE_ERRORS_ALLOWED);
  });

  it("starts from GitHub", async () => {
    mocks.publish.mockResolvedValue({ ok: true, branch: "b", prUrl: "u", prNumber: 1 });
    await publish(request({ repoId: "r", files: FILES }));
    expect(Object.keys(mocks.publish.mock.calls[0][4])).toEqual(["app/page.tsx", "next.config.mjs", "package.json"]);
    const config = mocks.publish.mock.calls[0][4]["next.config.mjs"];
    expect(config).toContain('KEPT: "yes"');
    expect(config).not.toContain("ignoreBuildErrors");
  });

  it("starts from the setup script", async () => {
    vi.stubGlobal("fetch", (url: string, init: { body: string }) => exportZip(new NextRequest(`http://localhost${url}`, { method: "POST", body: init.body })));
    const script = await fetchSetupScript(FILES);
    expect(script.name).toBe("nirlo-nextjs-setup.ps1");
    expect(script.text).toMatch(/^\$ErrorActionPreference/);
    expect(script.text).toContain('"next.config.mjs"');
    expect(script.text).not.toContain('"next.config.ts"');
    expect(script.text).toContain(TYPE_ERRORS_ALLOWED);
  });

  it("says why when the script cannot be made", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "Busy" }, { status: 503 }));
    await expect(fetchSetupScript(FILES)).rejects.toThrow("Busy");
  });
});

describe("a project whose paths start with a slash", () => {
  const read = (files: Record<string, string>, entry?: string) => {
    const artifact = { type: "react-app", title: "App", payload: { files, entry } };
    const parsed = parseBuilderArtifact(`<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact })}</quill-artifact>`);
    return (parsed as { payload: { files: Record<string, string>; entry?: string } }).payload;
  };

  it("is read under the names that its imports look for", () => {
    const { files, entry } = read({ "/src/index.js": 'import App from "./App"', "./src/App.js": "a" }, "/src/index.js");
    expect(files).toEqual({ "src/index.js": 'import App from "./App"', "src/App.js": "a" });
    expect(entry).toBe("src/index.js");
    expect(generatePreviewHtml(files, entry)).toContain('const entry = "src/index.js"');
  });

  it("keeps both files when two paths have one name", () => {
    const files = { "/src/App.js": "a", "src/App.js": "b" };
    expect(read(files, "src/App.js").files).toEqual(files);
  });
});

describe("withTypeErrorsAllowed", () => {
  const ALLOWED = `// Lets "next build" finish despite type errors. Remove the line below to check types again.
  typescript: { ignoreBuildErrors: true },`;
  const project = (files: Record<string, string>) => ({ "package.json": '{"dependencies":{"next":"^16.0.0"}}', "app/page.tsx": "", ...files });
  const configOf = (name: string, source: string) => withTypeErrorsAllowed<string>(project({ [name]: source }))[name];

  it("lets a typed Next.js project build, whatever the form of its config", () => {
    expect(withTypeErrorsAllowed(project({}))["next.config.mjs"]).toContain(ALLOWED);
    expect(configOf("next.config.mjs", "export default {};")).toBe(`export default {\n  ${ALLOWED}\n};`);
    expect(configOf("next.config.js", "const a = {\n  b: 1,\n};\nmodule.exports = a;")).toBe(`const a = {\n  ${ALLOWED}\n  b: 1,\n};\nmodule.exports = a;`);
    expect(configOf("next.config.ts", "const a: NextConfig = { b: 1 }\n\nexport default a")).toBe(`const a: NextConfig = {\n  ${ALLOWED}\n b: 1 }\n\nexport default a`);
  });

  it("leaves a choice already made, another form and another project as they are", () => {
    for (const source of ["export default { typescript: { tsconfigPath: 'a.json' } };", "const a = {};\nexport default withMDX(a);", "export default () => ({});"]) {
      expect(configOf("next.config.mjs", source)).toBe(source);
    }
    for (const files of [{ "package.json": "{}", "app/page.tsx": "" }, { "package.json": '{"dependencies":{"next":"16"}}', "app/page.jsx": "" }]) expect(withTypeErrorsAllowed<string>(files)).toBe(files);
  });

  it("reads a config of the largest size", () => {
    for (const text of ["export default a ", "module.exports = ", "const a: ", "typescript ", " ", "\n", "export default a\n", "typescript" + " ".repeat(1000)]) configOf("next.config.mjs", text.repeat(2_000_000 / text.length));
    configOf("next.config.mjs", `export default a${" ".repeat(2_000_000)}x`);
    configOf("next.config.mjs", `typescript${" ".repeat(2_000_000)}x`);
  }, 5_000);
});
