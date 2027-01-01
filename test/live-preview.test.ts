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
const list = vi.hoisted(() => vi.fn());
const killOne = vi.hoisted(() => vi.fn());
const getInfo = vi.hoisted(() => vi.fn());
vi.mock("@e2b/code-interpreter", () => ({ Sandbox: { create, list, kill: killOne, getInfo } }));

import nextConfig from "../next.config";
import { allowPreviewHost } from "@/lib/execution/next-preview";
import { createPreviewSandbox, E2B_PREVIEW_TEMPLATES, PREVIEW_BUSY_TEXT, PREVIEW_UNAVAILABLE_TEXT, previewProjectKey, stopOlderPreviews, stopPreview } from "@/lib/execution/service";
import { RateLimitError, ServiceBusyError } from "e2b";
import { systemText } from "@/lib/i18n/system-texts";
import { FR } from "@/lib/i18n/fr";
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
    expect(create).toHaveBeenCalledWith("code-interpreter-v1", { apiKey: "test", timeoutMs: 300_000, retries: 1 });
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

describe("the machines of a project", () => {
  const key = previewProjectKey("user-1", "chat-1")!;
  const start = (extra: object = {}) =>
    createPreviewSandbox({ template: "t", files: {}, startCommand: "start", projectKey: key, ...extra });
  const machine = (sandboxId: string, project?: string, minute = 0) => ({
    sandboxId,
    startedAt: new Date(2026, 0, 1, 0, minute),
    metadata: project ? { nirloProject: project } : {},
  });

  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue(sandbox);
    killOne.mockResolvedValue(true);
    list.mockReturnValue({ nextItems: async () => [] });
    vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "e2b");
    vi.stubEnv("E2B_API_KEY", "test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stops the older previews of the same user and chat only, even if E2B lists them all", async () => {
    list.mockReturnValue({
      nextItems: async () => [
        machine("abc", key, 5),
        machine("older", key),
        // Started while this answer was on its way: it is the one on screen.
        machine("newer", key, 6),
        machine("other-chat", previewProjectKey("user-1", "chat-2")),
        machine("other-user", previewProjectKey("user-2", "chat-1")),
        machine("code-execution"),
        { sandboxId: "no-metadata" },
      ],
    });
    expect((await start()).ok).toBe(true);
    expect(create.mock.calls[0][1]).toMatchObject({ metadata: { nirloProject: key } });
    // The answer does not wait for it.
    expect(list).not.toHaveBeenCalled();
    await stopOlderPreviews(key, "abc");
    expect(list.mock.calls[0][0]).toMatchObject({ query: { metadata: { nirloProject: key }, state: ["running"] } });
    expect(killOne.mock.calls.map(([id]) => id)).toEqual(["older"]);
  });

  it("stops nothing when its own preview is not in the list", async () => {
    list.mockReturnValue({ nextItems: async () => [machine("older", key), machine("newer", key, 6)] });
    await stopOlderPreviews(key, "abc");
    expect(killOne).not.toHaveBeenCalled();
  });

  it("stops the preview its user closed, never the machine of someone else", async () => {
    getInfo.mockResolvedValueOnce(machine("abc", key));
    await stopPreview(key, "abc");
    expect(killOne.mock.calls.map(([id]) => id)).toEqual(["abc"]);
    for (const other of [machine("x", previewProjectKey("user-2", "chat-1")), machine("x", previewProjectKey("user-1", "chat-2")), machine("x"), {}]) {
      getInfo.mockResolvedValueOnce(other);
      await stopPreview(key, "x");
    }
    getInfo.mockRejectedValueOnce(new Error("ended"));
    await expect(stopPreview(key, "abc")).resolves.toBeUndefined();
    expect(killOne).toHaveBeenCalledTimes(1);
  });

  it("gives no label without a chat", async () => {
    expect((await start({ projectKey: undefined })).ok).toBe(true);
    expect(create.mock.calls[0][1]).not.toHaveProperty("metadata");
  });

  it("never throws when an older preview cannot be stopped", async () => {
    list.mockReturnValue({ nextItems: async () => [machine("abc", key, 5), machine("older", key)] });
    killOne.mockRejectedValue(new Error("no"));
    await expect(stopOlderPreviews(key, "abc")).resolves.toBeUndefined();
    expect(killOne).toHaveBeenCalledTimes(1);
    list.mockReturnValue({ nextItems: async () => Promise.reject(new Error("no")) });
    await expect(stopOlderPreviews(key, "abc")).resolves.toBeUndefined();
  });

  it.each([new RateLimitError("429: 10 sandboxes, team x"), new ServiceBusyError("no capacity")])(
    "says that the service is busy, in our words, and counts nothing: %s",
    async (error) => {
      create.mockRejectedValueOnce(error);
      const onMachine = vi.fn(async () => true);
      expect(await start({ onMachine })).toEqual({
        ok: false,
        isBusy: true,
        error: PREVIEW_BUSY_TEXT,
        detail: expect.any(String),
      });
      expect(onMachine).not.toHaveBeenCalled();
      expect(systemText(FR, PREVIEW_BUSY_TEXT)).toMatch(/^L’aperçu en direct est très demandé/);
    },
  );

  it("shows none of the words of E2B, whatever it refuses", async () => {
    const raw = "402: team-secret has no credit left";
    const refusals = [new Error(raw), Object.assign(new Error(raw), { name: "AuthenticationError" }), raw];
    for (const refusal of refusals) {
      create.mockRejectedValueOnce(refusal);
      const result = await start();
      expect(result).toMatchObject({ ok: false, error: PREVIEW_UNAVAILABLE_TEXT });
      expect(result.codeError).toBeUndefined();
      expect(result.isBusy).toBeUndefined();
    }
    sandbox.files.write.mockRejectedValueOnce(new Error(raw));
    expect((await start({ files: { a: "a" } })).error).toBe("Preview sandbox failed.");
    sandbox.commands.run.mockRejectedValueOnce(new Error(raw));
    expect((await start()).error).toBe(PREVIEW_UNAVAILABLE_TEXT);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    expect((await start({ readyTimeoutMs: 1 })).error).toBe("Preview sandbox failed.");
    for (const text of [PREVIEW_UNAVAILABLE_TEXT, "Preview sandbox failed."]) expect(systemText(FR, text)).toMatch(/^L’aperçu/);
  });

  it("counts once a machine is there, and stops it when the count is refused", async () => {
    expect((await start({ onMachine: async () => false })).ok).toBe(false);
    expect(sandbox.kill).toHaveBeenCalledTimes(1);
    expect(sandbox.files.write).not.toHaveBeenCalled();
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
  expect(Object.keys(files).sort()).toEqual([".npmrc", "next.config.mjs", "next.config.original.mjs", "package.json"]);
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
