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
      prepareFiles: allowPreviewHost,
      startCommand: "start",
    });

    expect(result).toEqual({ ok: true, sbxId: "abc", previewUrl: `https://${HOST}` });
    expect(create).toHaveBeenCalledWith("code-interpreter-v1", { apiKey: "test", timeoutMs: 300_000 });
    expect(sandbox.files.write).toHaveBeenCalledWith("app/page.tsx", "page");
    expect(sandbox.files.write).toHaveBeenCalledWith("next.config.mjs", expect.stringContaining(HOST));
    expect(sandbox.commands.run).toHaveBeenCalledWith("start", { background: true, timeoutMs: 0 });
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
  ])("keeps the settings of %s and allows the preview host only", async (_name, files) => {
    for (const [name, content] of Object.entries(allowPreviewHost(files, HOST))) writeFileSync(join(dir, name), content);
    const config = await loadConfig("phase-development-server", dir);
    expect(config.env).toEqual({ KEPT: "yes" });
    expect(config.allowedDevOrigins).toEqual([HOST]);
  });

  it("wraps a TypeScript config and keeps the original beside it", () => {
    const files = allowPreviewHost({ "next.config.ts": "original" }, HOST);
    expect(files["next.config.original.ts"]).toBe("original");
    expect(files["next.config.ts"]).toContain('from "./next.config.original"');
    expect(files["next.config.ts"]).toContain(HOST);
  });
});

it("frames only the site itself and E2B sandboxes, in both policies", async () => {
  const directive = (policy: string | null | undefined) =>
    policy?.split("; ").find((part) => part.startsWith("frame-src"));
  const expected = "frame-src 'self' https://*.e2b.app";

  expect(directive(proxy(new NextRequest("https://nirlo.app/agent")).headers.get("Content-Security-Policy"))).toBe(expected);
  const [{ headers }] = await nextConfig.headers!();
  expect(directive(headers.find((h) => h.key === "Content-Security-Policy-Report-Only")?.value)).toBe(expected);
});
