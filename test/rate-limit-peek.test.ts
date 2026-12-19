import { afterEach, describe, expect, it, vi } from "vitest";

// IS_PRODUCTION and the fallback flag are read when the module loads: import it fresh per case.
async function loadRateLimit(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value as string);
  return import("@/lib/observability/rate-limit");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const NO_UPSTASH = { UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" };

describe("peekRateLimit without Upstash", () => {
  it("reads the in-memory count outside production", async () => {
    const { checkRateLimit, peekRateLimit } = await loadRateLimit({ ...NO_UPSTASH, NODE_ENV: "test" });
    const input = { key: "peek:dev", max: 20, windowMs: 60_000 };
    await checkRateLimit(input);
    await checkRateLimit(input);
    expect(await peekRateLimit(input)).toMatchObject({ limit: 20, used: 2, remaining: 18 });
  });

  it("shows no number in production, even with the in-memory fallback on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { checkRateLimit, peekRateLimit } = await loadRateLimit({
      ...NO_UPSTASH,
      NODE_ENV: "production",
      ALLOW_INMEMORY_RATELIMIT_FALLBACK: "true",
    });
    const input = { key: "peek:prod", max: 20, windowMs: 60_000 };
    expect((await checkRateLimit(input)).allowed).toBe(true);
    expect(await peekRateLimit(input)).toBeNull();
  });

  it("warns once per instance that production counters are not shared", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { checkRateLimit } = await loadRateLimit({
      ...NO_UPSTASH,
      NODE_ENV: "production",
      ALLOW_INMEMORY_RATELIMIT_FALLBACK: "true",
    });
    await checkRateLimit({ key: "warn:a", max: 5, windowMs: 60_000 });
    await checkRateLimit({ key: "warn:b", max: 5, windowMs: 60_000 });
    const notices = warn.mock.calls.filter((call) => String(call[0]).includes("not configured in production"));
    expect(notices).toHaveLength(1);
  });
});
