import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isSandboxEnabled } from "@/lib/execution/docker";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("terminal client", () => {
  let server: Server;
  let url: string;
  let home: string;
  let keys: (string | undefined)[];
  let modes: string[];
  let tiers: string[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      keys.push(req.headers.authorization);
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        modes.push(JSON.parse(body).mode);
        tiers.push(JSON.parse(body).tier);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end('data: {"type":"text","delta":"PONG"}\n\ndata: {"type":"done","usage":{}}\n\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    home = mkdtempSync(join(tmpdir(), "nirlo-cli-"));
  });
  afterAll(() => {
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  beforeEach(() => {
    keys = [];
    modes = [];
    tiers = [];
    rmSync(join(home, ".quillrc"), { force: true });
  });

  function run(env: Record<string, string>, args = ["hi"], input = "") {
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        ["cli/index.mjs", ...args],
        // Only these variables: a key or an address of the developer's shell must not leak in.
        { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ...env } as unknown as NodeJS.ProcessEnv },
        (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr }),
      );
      child.stdin?.end(input);
    });
  }

  it("reads the NIRLO_ names", async () => {
    const result = await run({ NIRLO_URL: url, NIRLO_CLI_KEY: "new", NIRLO_MODE: "thinking", NIRLO_TIER: "critical" });
    expect(result.stdout).toContain("PONG");
    expect(keys).toEqual(["Bearer new"]);
    expect(modes).toEqual(["thinking"]);
    expect(tiers).toEqual(["critical"]);
  });

  it("still reads the QUILL_ names", async () => {
    await run({ QUILL_URL: url, QUILL_CLI_KEY: "old", QUILL_MODE: "thinking", QUILL_TIER: "critical" });
    expect(keys).toEqual(["Bearer old"]);
    expect(modes).toEqual(["thinking"]);
    expect(tiers).toEqual(["critical"]);
  });

  it("prefers NIRLO_ when both are set, and QUILL_ when NIRLO_ is empty", async () => {
    await run({ NIRLO_URL: url, QUILL_URL: "http://127.0.0.1:1", NIRLO_CLI_KEY: "new", QUILL_CLI_KEY: "old" });
    await run({ NIRLO_URL: "", QUILL_URL: url, NIRLO_CLI_KEY: "", QUILL_CLI_KEY: "old" });
    expect(keys).toEqual(["Bearer new", "Bearer old"]);
  });

  it("puts the variables before ~/.quillrc, which works alone", async () => {
    writeFileSync(join(home, ".quillrc"), JSON.stringify({ url, key: "file" }));
    await run({});
    await run({ NIRLO_CLI_KEY: "new" });
    expect(keys).toEqual(["Bearer file", "Bearer new"]);
  });

  it("calls itself Nirlo in the help and when it opens", async () => {
    const help = await run({}, ["--help"]);
    expect(help.stdout).toContain("Nirlo CLI — your AI agent in the terminal");
    const session = await run({ NIRLO_URL: url, NIRLO_CLI_KEY: "new" }, [], "exit\n");
    expect(session.stdout).toContain(`Nirlo — fast mode · ${url}`);
    expect(help.stdout + session.stdout).not.toContain("Quill AI");
  });

  it("does not replace an empty address with the default one", async () => {
    const result = await run({ NIRLO_URL: "", NIRLO_CLI_KEY: "new" });
    expect(result.code).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/invalid url|failed to parse url/i);
  });
});

describe("/api/cli/chat key", () => {
  async function status(key: string) {
    const { POST } = await import("@/app/api/cli/chat/route");
    const res = await POST(
      new Request("http://localhost/api/cli/chat", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}` },
        body: JSON.stringify({ messages: [] }),
      }) as never,
    );
    return res.status;
  }

  // 400 (empty messages) means that the key was accepted.
  it.each([
    ["the NIRLO_ name", "new", "", "new", 400],
    ["the QUILL_ name", "", "old", "old", 400],
    ["NIRLO_ over QUILL_", "new", "old", "new", 400],
    ["no longer QUILL_ once NIRLO_ is set", "new", "old", "old", 401],
    ["no key at all", "", "", "", 503],
  ])("%s: %j %j, sent %j, gives %i", async (_label, current, former, sent, expected) => {
    vi.stubEnv("NIRLO_CLI_KEY", current);
    vi.stubEnv("QUILL_CLI_KEY", former);
    expect(await status(sent)).toBe(expected);
  });
});

describe("local sandbox switch", () => {
  it.each([
    ["true", "", true],
    ["", "true", true],
    ["false", "true", false],
    ["", "", false],
  ])("NIRLO_=%j QUILL_=%j gives %s", (current, former, expected) => {
    vi.stubEnv("NIRLO_SANDBOX_CONTAINER_ENABLED", current);
    vi.stubEnv("QUILL_SANDBOX_CONTAINER_ENABLED", former);
    expect(isSandboxEnabled()).toBe(expected);
  });
});

describe("Android app address", () => {
  it.each([
    ["https://new.example", "https://old.example", "https://new.example"],
    ["", "https://old.example", "https://old.example"],
    ["", "", "https://nirlo.app"],
  ])("NIRLO_=%j QUILL_=%j gives %s", async (current, former, expected) => {
    vi.stubEnv("NIRLO_APP_URL", current);
    vi.stubEnv("QUILL_APP_URL", former);
    const { default: config } = await import("../mobile/capacitor.config");
    expect(config.server?.url).toBe(expected);
  });
});
