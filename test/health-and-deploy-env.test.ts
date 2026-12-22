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
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("answers 503 when the database is down", async () => {
    execute.mockRejectedValue(new Error("unreachable"));
    const { code, body } = await health();
    expect(code).toBe(503);
    expect(body.status).toBe("down");
  });

  it("answers 200 when only the model provider is down, 503 with ?readiness=1", async () => {
    const { code, body } = await health();
    expect(code).toBe(200);
    expect(body).toMatchObject({ status: "ok", readinessStatus: "down" });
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

  it("asks a preview for the database and the auth secret only", () => {
    const { DATABASE_URL, BETTER_AUTH_SECRET } = all;
    expect(run({ DATABASE_URL, BETTER_AUTH_SECRET, VERCEL_ENV: "preview" }).code).toBe(0);
    expect(run({ BETTER_AUTH_SECRET, VERCEL_ENV: "preview" }).code).toBe(1);
  });

  it("runs on Vercel only, not in npm run build", () => {
    const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
    expect(read("vercel.json").buildCommand).toBe("node scripts/check-deploy-env.mjs && npm run build");
    expect(read("package.json").scripts.build).not.toContain("check-deploy-env");
  });
});
