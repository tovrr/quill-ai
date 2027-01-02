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

const NO_UPSTASH = {
  UPSTASH_REDIS_REST_URL: "",
  UPSTASH_REDIS_REST_TOKEN: "",
  KV_REST_API_URL: "",
  KV_REST_API_TOKEN: "",
  DATABASE_URL: "",
};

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
    const notices = warn.mock.calls.filter((call) => String(call[0]).includes("No shared counter in production"));
    expect(notices).toHaveLength(1);
  });
});

describe("releaseRateLimit with Upstash", () => {
  const UPSTASH = {
    ...NO_UPSTASH,
    NODE_ENV: "production",
    UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
    UPSTASH_REDIS_REST_TOKEN: "token",
  };
  afterEach(() => vi.unstubAllGlobals());

  it("deletes the counter under its prefixed key", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json([{ result: 1 }]));
    vi.stubGlobal("fetch", fetchMock);
    const { releaseRateLimit } = await loadRateLimit(UPSTASH);
    await releaseRateLimit("slot");
    expect(fetchMock.mock.calls[0][0]).toBe("https://upstash.example.test/pipeline");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual([["DEL", "quill:ratelimit:slot"]]);
  });

  it("gives one use back with a decrement", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json([{ result: 1 }]));
    vi.stubGlobal("fetch", fetchMock);
    const { giveBackRateLimit } = await loadRateLimit(UPSTASH);
    await giveBackRateLimit("slot");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual([["DECR", "quill:ratelimit:slot"]]);
  });

  it("never throws when Upstash fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const { releaseRateLimit } = await loadRateLimit(UPSTASH);
    await expect(releaseRateLimit("slot")).resolves.toBeUndefined();
  });
});

describe("Upstash configuration names", () => {
  function mockUpstash() {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: [{ result: 1 }, { result: 1 }, { result: 60_000 }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses KV_REST_API_URL and KV_REST_API_TOKEN, the names Vercel Storage creates", async () => {
    const fetchMock = mockUpstash();
    const { checkRateLimit } = await loadRateLimit({
      ...NO_UPSTASH,
      NODE_ENV: "production",
      KV_REST_API_URL: "https://kv.example.test",
      KV_REST_API_TOKEN: "kv-token",
    });
    const result = await checkRateLimit({ key: "kv:a", max: 5, windowMs: 60_000 });
    expect(result).toMatchObject({ allowed: true, remaining: 4 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://kv.example.test/pipeline");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer kv-token");
  });

  it("prefers UPSTASH_REDIS_REST_* when both pairs are set", async () => {
    const fetchMock = mockUpstash();
    const { checkRateLimit } = await loadRateLimit({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
      UPSTASH_REDIS_REST_TOKEN: "upstash-token",
      KV_REST_API_URL: "https://kv.example.test",
      KV_REST_API_TOKEN: "kv-token",
    });
    await checkRateLimit({ key: "kv:b", max: 5, windowMs: 60_000 });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://upstash.example.test/pipeline");
  });

  it("never mixes a URL from one pair with a token from the other", async () => {
    const fetchMock = mockUpstash();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { peekRateLimit } = await loadRateLimit({
      ...NO_UPSTASH,
      NODE_ENV: "production",
      ALLOW_INMEMORY_RATELIMIT_FALLBACK: "true",
      UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
      KV_REST_API_TOKEN: "kv-token",
    });
    expect(await peekRateLimit({ key: "kv:c", max: 5, windowMs: 60_000 })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
