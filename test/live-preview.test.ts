import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import loadConfig from "next/dist/server/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sandbox = vi.hoisted(() => ({
  sandboxId: "abc",
  getHost: (port: number) => `${port}-abc.e2b.app`,
  files: { write: vi.fn() },
  commands: { run: vi.fn() },
  kill: vi.fn(async () => undefined),
}));
const create = vi.hoisted(() => vi.fn());
vi.mock("@e2b/code-interpreter", () => ({ Sandbox: { create } }));

import nextConfig from "../next.config";
import { allowPreviewHost } from "@/lib/execution/next-preview";
import { createPreviewSandbox, E2B_PREVIEW_TEMPLATES } from "@/lib/execution/service";
import { proxy } from "@/proxy";

const HOST = "3000-abc.e2b.app";

describe("createPreviewSandbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue(sandbox);
    vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "e2b");
    vi.stubEnv("E2B_API_KEY", "test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses the public E2B template, the real host, and a server that is not cut after 60 s", async () => {
    const result = await createPreviewSandbox({
      template: E2B_PREVIEW_TEMPLATES["nextjs-bundle"],
      files: { "app/page.tsx": "page" },
      images: { "public/images/a.png": Buffer.from([137, 80, 0, 255]) },
      prepareFiles: allowPreviewHost,
      startCommand: "start",
    });

    expect(result).toEqual({ ok: true, sbxId: "abc", previewUrl: `https://${HOST}` });
    expect(create).toHaveBeenCalledWith("code-interpreter-v1", { apiKey: "test", timeoutMs: 300_000 });
    expect(sandbox.files.write).toHaveBeenCalledWith("app/page.tsx", "page");
    const image = sandbox.files.write.mock.calls.find(([path]) => path === "public/images/a.png")?.[1] as unknown as Blob;
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([137, 80, 0, 255]);
    expect(sandbox.files.write).toHaveBeenCalledWith("next.config.mjs", expect.stringContaining(HOST));
    expect(sandbox.commands.run).toHaveBeenCalledWith("start", expect.objectContaining({ background: true, timeoutMs: 0 }));
  });
});

describe("a project whose server never answers", () => {
  it("gives back the error the server showed", async () => {
    vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "e2b");
    vi.stubEnv("E2B_API_KEY", "test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    create.mockResolvedValue(sandbox);
    sandbox.commands.run.mockImplementationOnce(async (_command: string, options: { onStderr: (data: string) => void }) => {
      options.onStderr("⨯ ./app/page.tsx\nModule not found: ");
      options.onStderr("Can't resolve 'x'\n");
    });
    const result = await createPreviewSandbox({ template: "t", files: {}, startCommand: "start", readyTimeoutMs: 1 });
    expect(result).toMatchObject({ ok: false, codeError: "⨯ ./app/page.tsx\nModule not found: Can't resolve 'x'" });
    expect(sandbox.kill).toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
});

describe("a start that E2B refuses (too many at once, or no credit left)", () => {
  it("blames no code, so that nothing is sent to the builder", async () => {
    vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "e2b");
    vi.stubEnv("E2B_API_KEY", "test");
    create.mockRejectedValueOnce(new Error("429: the maximum number of concurrent sandboxes was reached"));
    const result = await createPreviewSandbox({ template: "t", files: {}, startCommand: "start" });
    expect(result.ok).toBe(false);
    expect(result.codeError).toBeUndefined();
    vi.unstubAllEnvs();
  });
});

describe("allowPreviewHost", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "live-preview-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // Next.js itself reads the result, so a wrapper it cannot load fails here.
  it.each<[string, Record<string, string>]>([
    ["next.config.mjs", { "next.config.mjs": 'export default { env: { KEPT: "yes" } };' }],
    ["a CommonJS next.config.js", { "next.config.js": 'module.exports = { env: { KEPT: "yes" } };' }],
    ["a config function", { "next.config.js": 'module.exports = async () => ({ env: { KEPT: "yes" } });' }],
    [
      "an ES module next.config.js",
      { "next.config.js": 'export default { env: { KEPT: "yes" } };', "package.json": '{"type":"module"}' },
    ],
    [
      "a next.config.ts that Next.js 14 cannot read",
      {
        "next.config.ts": 'import type { NextConfig } from "next";\nconst c: NextConfig = { env: { KEPT: "yes" } };\nexport default c;',
        "package.json": '{"dependencies":{"next":"^14.1.0"}}',
      },
    ],
  ])("keeps the settings of %s and allows the preview host only", async (_name, files) => {
    for (const [name, content] of Object.entries(await allowPreviewHost(files, HOST))) writeFileSync(join(dir, name), content);
    const config = await loadConfig("phase-development-server", dir);
    expect(config.env).toEqual({ KEPT: "yes" });
    expect(config.allowedDevOrigins).toEqual([HOST]);
  });

  it("wraps a TypeScript config and keeps the original beside it", async () => {
    const files = await allowPreviewHost(
      { "next.config.ts": "original", "package.json": '{"dependencies":{"next":"^16"}}' },
      HOST,
    );
    expect(files["next.config.original.ts"]).toBe("original");
    expect(files["next.config.ts"]).toContain('from "./next.config.original"');
    expect(files["next.config.ts"]).toContain(HOST);
  });
});

it("gives Next.js 14 no TypeScript config", async () => {
  const packageJson = '{"dependencies":{"next":"^14.1.0"}}';
  const files = await allowPreviewHost({ "next.config.ts": "export default {}", "package.json": packageJson }, HOST);
  expect(Object.keys(files).sort()).toEqual(["next.config.mjs", "next.config.original.mjs", "package.json"]);
});

it("frames only the site itself and E2B sandboxes, and sends one policy only", async () => {
  const directive = (policy: string | null | undefined) =>
    policy?.split("; ").find((part) => part.startsWith("frame-src"));
  const expected = "frame-src 'self' https://*.e2b.app";

  expect(directive(proxy(new NextRequest("https://nirlo.app/agent")).headers.get("Content-Security-Policy"))).toBe(expected);
  const [{ headers }] = await nextConfig.headers!();
  expect(headers.filter((h) => h.key.startsWith("Content-Security-Policy"))).toEqual([]);
});

it("loads images from the site itself and from the icons of Drive only", () => {
  const policy = proxy(new NextRequest("https://nirlo.app/agent")).headers.get("Content-Security-Policy");
  expect(policy?.split("; ").find((part) => part.startsWith("img-src"))).toBe(
    "img-src 'self' data: blob: https://drive-thirdparty.googleusercontent.com",
  );
});
