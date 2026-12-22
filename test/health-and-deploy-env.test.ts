import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.hoisted(() => vi.fn());
vi.mock("@/db", () => ({ db: { execute } }));

import { GET } from "@/app/api/health/route";

const health = async (query = "") => {
  const res = await GET(new Request(`http://localhost/api/health${query}`));
  return { code: res.status, body: await res.json() };
};

describe("/api/health", () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue([]);
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("answers 200 when the database answers", async () => {
    const { code, body } = await health();
    expect(code).toBe(200);
    expect(body.status).toBe("ok");
  });

  it.each(["", "?readiness=1"])("answers 503 without any technical detail when the database is down (%j)", async (query) => {
    execute.mockRejectedValue(new Error("connect ECONNREFUSED db.internal"));
    const { code, body } = await health(query);
    expect(code).toBe(503);
    expect(body).toEqual({ status: "down", readinessStatus: "down", checkedAt: expect.any(String) });
  });

  it("answers 503 quickly when the database hangs", async () => {
    vi.stubEnv("HEALTH_CHECK_TIMEOUT_MS", "20");
    execute.mockReturnValue(new Promise(() => {}));
    expect((await health()).code).toBe(503);
  });

  it("answers 200 when only the model provider is down, 503 with ?readiness=1", async () => {
    expect((await health()).code).toBe(200);
    expect((await health("?readiness=1")).code).toBe(503);
  });

  it("tries the database twice before calling it down", async () => {
    execute.mockRejectedValueOnce(new Error("waking up"));
    expect((await health()).code).toBe(200);
  });

  it("?liveness=1 answers 200 without touching the database", async () => {
    execute.mockRejectedValue(new Error("unreachable"));
    expect((await health("?liveness=1")).code).toBe(200);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("scripts/check-deploy-env.mjs", () => {
  const all = {
    DATABASE_URL: "db-value",
    BETTER_AUTH_SECRET: "secret-value",
    BETTER_AUTH_URL: "https://example.com",
    GOOGLE_GENERATIVE_AI_API_KEY: "key-value",
  };
  const run = (env: Record<string, string>) => {
    const out = spawnSync(process.execPath, ["scripts/check-deploy-env.mjs"], {
      env: env as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
    return { code: out.status, text: out.stdout + out.stderr };
  };

  it("passes when everything is set", () => {
    expect(run({ ...all, VERCEL_ENV: "production" }).code).toBe(0);
  });

  it.each(Object.keys(all))("stops a production deployment without %s, and prints no value", (name) => {
    const { code, text } = run({ ...all, [name]: " ", VERCEL_ENV: "production" });
    expect(code).toBe(1);
    expect(text).toContain(name);
    for (const value of Object.values(all)) expect(text).not.toContain(value);
  });

  it("does not stop a preview", () => {
    expect(run({ VERCEL_ENV: "preview" }).code).toBe(0);
  });

  it("runs on Vercel only, not in npm run build", () => {
    const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
    expect(read("vercel.json").buildCommand).toBe("node scripts/check-deploy-env.mjs && npm run build");
    expect(read("package.json").scripts.build).not.toContain("check-deploy-env");
  });
});
