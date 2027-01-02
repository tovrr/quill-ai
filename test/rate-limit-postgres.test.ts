import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// checkRateLimit / peekRateLimit with the Postgres counter in place of Upstash. The SQL itself
// is in rate-limit-postgres.ts; here the counter module is mocked.

const counter = vi.hoisted(() => ({
  increment: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
  decrement: vi.fn(),
}));

vi.mock("@/lib/observability/rate-limit-postgres", () => ({
  isPostgresRateLimitEnabled: () => process.env.NODE_ENV === "production" && Boolean(process.env.DATABASE_URL),
  incrementPostgresCounter: counter.increment,
  readPostgresCounter: counter.read,
  deletePostgresCounter: counter.remove,
  decrementPostgresCounter: counter.decrement,
}));

async function loadRateLimit(env: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import("@/lib/observability/rate-limit");
}

const PROD_NO_UPSTASH = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://example.test/db",
  UPSTASH_REDIS_REST_URL: "",
  UPSTASH_REDIS_REST_TOKEN: "",
  KV_REST_API_URL: "",
  KV_REST_API_TOKEN: "",
  ALLOW_INMEMORY_RATELIMIT_FALLBACK: "true",
};

const input = { key: "websearch:daily:user:u1", max: 20, windowMs: 86_400_000 };

beforeEach(() => {
  counter.increment.mockReset();
  counter.read.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("rate limit with the Postgres counter", () => {
  it("counts in Postgres when Upstash is not configured", async () => {
    counter.increment.mockResolvedValue({ count: 3, resetAt: new Date(Date.now() + 60_000) });
    const { checkRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    expect(await checkRateLimit(input)).toMatchObject({ allowed: true, limit: 20, remaining: 17 });
    expect(counter.increment).toHaveBeenCalledWith(input.key, input.windowMs);
  });

  it("gives one use back where it was counted: in Postgres, or in memory while Postgres was unavailable", async () => {
    const { checkRateLimit, giveBackRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    counter.increment.mockResolvedValue({ count: 3, resetAt: new Date(Date.now() + 60_000) });
    await checkRateLimit(input);
    await giveBackRateLimit(input.key);
    expect(counter.decrement).toHaveBeenCalledExactlyOnceWith(input.key);

    counter.increment.mockResolvedValue(null);
    expect((await checkRateLimit(input)).remaining).toBe(19);
    await giveBackRateLimit(input.key);
    expect((await checkRateLimit(input)).remaining).toBe(19);
    expect(counter.decrement).toHaveBeenCalledTimes(1);
  });

  it("refuses once the shared count is over the limit", async () => {
    counter.increment.mockResolvedValue({ count: 21, resetAt: new Date(Date.now() + 60_000) });
    const { checkRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    const result = await checkRateLimit(input);
    expect(result).toMatchObject({ allowed: false, remaining: 0 });
    expect(result.unavailable).toBeUndefined();
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("shows the shared count, so the search counter goes down", async () => {
    counter.read.mockResolvedValue({ count: 5, resetAt: new Date(Date.now() + 3_600_000) });
    const { peekRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    expect(await peekRateLimit(input)).toMatchObject({ limit: 20, used: 5, remaining: 15 });
  });

  it("releases a counter in Postgres", async () => {
    const { releaseRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    await releaseRateLimit("slot");
    expect(counter.remove).toHaveBeenCalledWith("slot");
  });

  it("falls back to the per-instance counter when Postgres fails, and shows no number", async () => {
    counter.increment.mockResolvedValue(null);
    counter.read.mockResolvedValue(null);
    const { checkRateLimit, peekRateLimit } = await loadRateLimit(PROD_NO_UPSTASH);
    expect((await checkRateLimit(input)).allowed).toBe(true);
    expect(await peekRateLimit(input)).toBeNull();
  });

  it("fails closed when Postgres fails and the in-memory fallback is off", async () => {
    counter.increment.mockResolvedValue(null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { checkRateLimit } = await loadRateLimit({ ...PROD_NO_UPSTASH, ALLOW_INMEMORY_RATELIMIT_FALLBACK: "false" });
    expect(await checkRateLimit(input)).toMatchObject({ allowed: false, unavailable: true, retryAfterSeconds: 30 });
  });

  it("does not use Postgres outside production", async () => {
    const { checkRateLimit } = await loadRateLimit({ ...PROD_NO_UPSTASH, NODE_ENV: "test" });
    await checkRateLimit(input);
    expect(counter.increment).not.toHaveBeenCalled();
  });

  it("keeps Upstash first when it is configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ result: [{ result: 1 }, { result: 1 }, { result: 60_000 }] }))),
    );
    const { checkRateLimit } = await loadRateLimit({
      ...PROD_NO_UPSTASH,
      UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
      UPSTASH_REDIS_REST_TOKEN: "t",
    });
    await checkRateLimit(input);
    expect(counter.increment).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
