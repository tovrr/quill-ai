import JSZip from "jszip";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
import { setupScriptFile } from "@/lib/builder/canvas-files";
import { projectPath, withProjectPaths } from "@/lib/builder/project-paths";

const ORDINARY = [
  "app/page.tsx",
  "app/blog/[id]/page.tsx",
  "app/[[...slug]]/page.tsx",
  "app/(group)/@alias/page.tsx",
  "app/(.)photo/page.tsx",
  "app/(..)(..)photo/page.tsx",
  ".env.example",
  ".github/workflows/ci.yml",
  ".gitignore",
  "src/_private/a-b.c.d.ts",
  "src/été/menu du jour.md",
  "console/com10.ts",
  "src/git/auxiliary.ts",
  "Dockerfile",
];

describe("projectPath", () => {
  it.each(ORDINARY)("leaves an ordinary path as it is: %s", (path) => expect(projectPath(path)).toBe(path));

  it.each([
    ["./src/a.ts", "src/a.ts"],
    ["/src//a.ts", "src/a.ts"],
    ["../../a.ts", "a.ts"],
    ["src/../../a.ts", "src/a.ts"],
    ["src\\..\\a.ts", "src/a.ts"],
    [".. /. ./a.ts", "a.ts"],
    ["D:\\work\\a.ts", "D_/work/a.ts"],
    ["\\\\server\\share\\a.ts", "server/share/a.ts"],
    ["a.txt:other", "a.txt_other"],
    ["a.ts. .", "a.ts"],
    ["src/aux.ts", "src/aux_.ts"],
    ["src/aux.test.ts", "src/aux_.test.ts"],
    ["app/con/page.tsx", "app/con_/page.tsx"],
    ["NUL", "NUL_"],
    ["com1 .txt", "com1 _.txt"],
    [".git/config", ".git_/config"],
    [".g\u200bit/config", ".git_/config"],
    ["GIT~1/config", "GIT~1_/config"],
    ["a\n\u202eb.ts", "ab.ts"],
    ["a\u00a0. ", "a"],
    ["...", "file"],
    ["..", "file"],
    ["", "file"],
  ])("writes %j as %j", (path, expected) => {
    expect(projectPath(path)).toBe(expected);
    expect(projectPath(expected)).toBe(expected);
  });
});

describe("withProjectPaths", () => {
  it("loses no file when two paths become the same", () => {
    expect(withProjectPaths({ "../a.ts": 1, "a.ts": 2, "/A.ts": 3 })).toEqual({ "a_1.ts": 1, "a.ts": 2, "A_2.ts": 3 });
  });

  it.each([
    [{ "..foo.ts": 1, "./..foo.ts": 2 }, { "..foo.ts": 1, "..foo_1.ts": 2 }],
    [{ ".env": 1, "./.env": 2, "/.env": 3 }, { ".env": 1, ".env_1": 2, ".env_2": 3 }],
    [{ "a.ts": 1, "a_1.ts": 2, "./a.ts": 3 }, { "a.ts": 1, "a_1.ts": 2, "a_2.ts": 3 }],
    [{ "...": 1, "..": 2, "": 3 }, { file: 1, file_1: 2, file_2: 3 }],
    [{ "d.x/a": 1, "./d.x/a": 2 }, { "d.x/a": 1, "d.x/a_1": 2 }],
  ])("gives each file its own name: %j", (files, expected) => {
    expect(withProjectPaths<number>(files as Record<string, number>)).toEqual(expected);
  });

  it("gives each file its own name, whatever the names", () => {
    // Few characters, so that many names become the same. A fixed seed: the same names each time.
    let seed = 1;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const parts = [".", "..", "/", "\\", "a", "A", "_", "_1", " ", "con", ".git", ":", "\u200b", "é"];
    for (let round = 0; round < 500; round += 1) {
      const paths = Array.from({ length: 40 }, () => Array.from({ length: random(7) }, () => parts[random(parts.length)]).join(""));
      const files = Object.fromEntries(paths.map((path, at) => [path, at]));
      const named = withProjectPaths(files);
      expect(Object.values(named).sort()).toEqual(Object.values(files).sort());
      for (const [name, at] of Object.entries(named)) {
        expect(projectPath(name)).toBe(name);
        if (projectPath(paths[at]) === paths[at]) expect(name).toBe(paths[at]);
      }
      const renamed = Object.keys(named).filter((name) => !(name in files)).map((name) => name.toLowerCase());
      expect(new Set(renamed).size).toBe(renamed.length);
    }
  });

  it.each<[string, () => string[]]>([
    ["many files with one name", () => Array.from({ length: 3000 }, (_, at) => `${"/".repeat(at)}./a.ts`)],
    ["many names already numbered", () => Array.from({ length: 20000 }, (_, at) => (at % 2 ? `a_${at}.ts` : `.${"/".repeat(at % 500)}/a_${at % 40}.ts`))],
    ["a long name of dots", () => [`${".".repeat(2e5)}a`, `./${".".repeat(2e5)}a`, ". ".repeat(2e5)]],
    ["a long name with dots inside", () => [`${"a.".repeat(2e5)}b`, `./${"a.".repeat(2e5)}b`, `${" .a".repeat(2e5)}`]],
    ["a long path", () => ["a/".repeat(2e5), "../".repeat(2e5), `${"b".repeat(2e5)}/c`, `./${"b".repeat(2e5)}/c`]],
  ])("is quick with %s", (_name, paths) => {
    const files = Object.fromEntries(paths().map((path) => [path, 1]));
    const start = performance.now();
    const named = withProjectPaths(files);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(Object.keys(named)).toHaveLength(Object.keys(files).length);
  });

  it("keeps the files and their order", () => {
    const files = Object.fromEntries(ORDINARY.map((path) => [path, path]));
    expect(Object.entries(withProjectPaths(files))).toEqual(Object.entries(files));
  });
});

describe("the files that leave Nirlo", () => {
  const files = { "../a.ts": "1", "app/[id]/page.tsx": "2" };
  const request = (body: object) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

  beforeEach(() => {
    mocks.publish.mockResolvedValue({ ok: true, branch: "b", prUrl: "u", prNumber: 1 });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("have their project path in the ZIP", async () => {
    const response = await exportZip(request({ artifactType: "nextjs-bundle", artifactTitle: "x", files }));
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    // `unsafeOriginalName` is the name in the archive, before JSZip cleans it on reading.
    const names = Object.values(zip.files).filter((file) => !file.dir).map((file) => file.unsafeOriginalName ?? file.name);
    expect(names).toEqual(["a.ts", "app/[id]/page.tsx"]);
  });

  it("have it on GitHub", async () => {
    await publish(request({ repoId: "r", files }));
    expect(mocks.publish.mock.calls[0][4]).toEqual({ "a.ts": "1", "app/[id]/page.tsx": "2" });
  });

  it("have it in the setup script, whose text holds them as plain ASCII", () => {
    const code = "it's ‘é’\r\n\u2028😀 </p>";
    const { text } = setupScriptFile({ "../a.ts": code, "l’été.ts": "" });
    const json = text.slice(text.indexOf("@'\n") + 3, text.indexOf("\n'@\n"));
    expect(json).toMatch(/^[\n\x20-\x7e]*$/);
    expect(json).not.toContain("'");
    expect(JSON.parse(json)).toEqual([{ path: "a.ts", text: code }, { path: "l’été.ts", text: "" }]);
    // Windows PowerShell 5.1 does not know it.
    expect(text).not.toContain("-AsHashtable");
    const [, afterInstall, afterBuild] = text.split(/^  npm .*$/m);
    for (const next of [afterInstall, afterBuild]) expect(next).toMatch(/^\n  if \(\$LASTEXITCODE -ne 0\) \{ exit \$LASTEXITCODE \}\n/);
  });
});
