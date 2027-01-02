import { errorForLog } from "@/lib/observability/error-reporting";
import {
  decrementPostgresCounter,
  deletePostgresCounter,
  incrementPostgresCounter,
  isPostgresRateLimitEnabled,
  readPostgresCounter,
} from "./rate-limit-postgres";

type Bucket = {
  count: number;
  resetAt: number;
};

type CheckRateLimitInput = {
  key: string;
  max: number;
  windowMs: number;
};

type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  /** True when no counter could answer: refused by default, not because the limit is reached. */
  unavailable?: true;
};

const IS_PRODUCTION = process.env.NODE_ENV === "production";
const ALLOW_IN_MEMORY_FALLBACK =
  process.env.ALLOW_INMEMORY_RATELIMIT_FALLBACK === "true" || !IS_PRODUCTION;

const globalStore = globalThis as typeof globalThis & {
  __quillRateLimitStore__?: Map<string, Bucket>;
};

const store = globalStore.__quillRateLimitStore__ ?? new Map<string, Bucket>();
globalStore.__quillRateLimitStore__ = store;

/** Past this many counters, the ended ones are removed before another is added. */
const MAX_BUCKETS = 10_000;

export function checkRateLimitInMemory(input: CheckRateLimitInput): RateLimitResult {
  const now = Date.now();
  const existing = store.get(input.key);

  if (!existing || existing.resetAt <= now) {
    if (store.size >= MAX_BUCKETS) {
      for (const [key, bucket] of store) if (bucket.resetAt <= now) store.delete(key);
    }
    const next: Bucket = {
      count: 1,
      resetAt: now + input.windowMs,
    };
    store.set(input.key, next);
    return {
      allowed: input.max >= 1,
      limit: input.max,
      remaining: Math.max(0, input.max - 1),
      retryAfterSeconds: Math.ceil(input.windowMs / 1000),
    };
  }

  if (existing.count >= input.max) {
    return {
      allowed: false,
      limit: input.max,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  store.set(input.key, existing);

  return {
    allowed: true,
    limit: input.max,
    remaining: Math.max(0, input.max - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

/**
 * UPSTASH_REDIS_REST_* first; else KV_REST_API_*, the names the Upstash integration of Vercel
 * Storage creates. A pair is taken whole, never a URL from one and a token from the other.
 */
function getUpstashConfig(): { url: string; token: string } | null {
  const pairs: Array<[string | undefined, string | undefined]> = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  ];
  for (const [rawUrl, rawToken] of pairs) {
    const url = rawUrl?.trim();
    const token = rawToken?.trim();
    if (url && token) return { url, token };
  }
  return null;
}

/** Asked of a caller refused because no counter answered: the window of the limit says nothing about it. */
const UNAVAILABLE_RETRY_SECONDS = 30;

function failClosedRateLimit(input: CheckRateLimitInput): RateLimitResult {
  return {
    allowed: false,
    limit: input.max,
    remaining: 0,
    retryAfterSeconds: Math.max(1, Math.min(UNAVAILABLE_RETRY_SECONDS, Math.ceil(input.windowMs / 1000))),
    unavailable: true,
  };
}

type UpstashPipelineResponse = {
  result?: Array<{ result?: number | string | null }>;
};

async function checkRateLimitUpstash(
  input: CheckRateLimitInput,
  cfg: { url: string; token: string }
): Promise<RateLimitResult | null> {

  try {
    const ttlSeconds = Math.max(1, Math.ceil(input.windowMs / 1000));
    const redisKey = `quill:ratelimit:${input.key}`;

    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", redisKey],
        ["EXPIRE", redisKey, ttlSeconds, "NX"],
        ["PTTL", redisKey],
      ]),
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });

    if (!res.ok) {
      throw new Error(`Upstash returned ${res.status}`);
    }

    const payload = (await res.json()) as UpstashPipelineResponse;
    const [incr, , pttl] = payload.result ?? [];
    const count = Number(incr?.result ?? 0);
    const pttlMs = Number(pttl?.result ?? input.windowMs);

    if (!Number.isFinite(count) || count <= 0) return null;

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((Number.isFinite(pttlMs) && pttlMs > 0 ? pttlMs : input.windowMs) / 1000)
    );

    return {
      allowed: count <= input.max,
      limit: input.max,
      remaining: Math.max(0, input.max - count),
      retryAfterSeconds,
    };
  } catch (error) {
    console.warn("[rate-limit] Upstash unavailable, using in-memory fallback:", errorForLog(error));
    return null;
  }
}

let warnedInMemoryInProduction = false;

/**
 * In production each server instance has its own memory: a counter kept there is not shared
 * between requests, so limits are loose and a count read back is wrong. Said once per instance.
 */
function warnInMemoryInProduction() {
  if (!IS_PRODUCTION || warnedInMemoryInProduction) return;
  warnedInMemoryInProduction = true;
  console.warn(
    "[rate-limit] No shared counter in production (no Upstash, Postgres counter unavailable): counters are kept per server instance.",
  );
}

/** The shared counter in Postgres (rate_limit_counter), or null when it cannot be used. */
async function checkRateLimitPostgres(input: CheckRateLimitInput): Promise<RateLimitResult | null> {
  if (!isPostgresRateLimitEnabled()) return null;
  const counter = await incrementPostgresCounter(input.key, input.windowMs);
  if (!counter) return null;
  return {
    allowed: counter.count <= input.max,
    limit: input.max,
    remaining: Math.max(0, input.max - counter.count),
    retryAfterSeconds: Math.max(1, Math.ceil((counter.resetAt.getTime() - Date.now()) / 1000)),
  };
}

export async function checkRateLimit(input: CheckRateLimitInput): Promise<RateLimitResult> {
  const cfg = getUpstashConfig();

  if (!cfg) {
    // Without Upstash, production counts in Postgres so that every instance shares the count.
    const shared = await checkRateLimitPostgres(input);
    if (shared) return shared;

    if (ALLOW_IN_MEMORY_FALLBACK) {
      warnInMemoryInProduction();
      return checkRateLimitInMemory(input);
    }

    console.error(
      "[rate-limit] Upstash is required in production but missing; failing closed.",
    );
    return failClosedRateLimit(input);
  }

  const distributed = await checkRateLimitUpstash(input, cfg);
  if (distributed) return distributed;

  if (ALLOW_IN_MEMORY_FALLBACK) {
    return checkRateLimitInMemory(input);
  }

  console.error(
    "[rate-limit] Upstash is unavailable in production and in-memory fallback is disabled; failing closed.",
  );
  return failClosedRateLimit(input);
}

/** Runs one command on a counter of Upstash. Never throws. */
async function sendToUpstash(cfg: { url: string; token: string }, command: "DEL" | "DECR", key: string): Promise<void> {
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([[command, `quill:ratelimit:${key}`]]),
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) throw new Error(`Upstash returned ${res.status}`);
  } catch (error) {
    console.warn("[rate-limit] could not release a counter in Upstash:", errorForLog(error));
  }
}

/**
 * Forgets a counter before its window ends, for a counter used as a lock. Never throws: a counter
 * that could not be removed ends with its window.
 */
export async function releaseRateLimit(key: string): Promise<void> {
  // The count may be in memory when the shared counter was unavailable.
  store.delete(key);

  const cfg = getUpstashConfig();
  if (cfg) await sendToUpstash(cfg, "DEL", key);
  else if (isPostgresRateLimitEnabled()) await deletePostgresCounter(key);
}

/** Takes back one use that checkRateLimit has just allowed. Never throws: at worst, the use stays counted. */
export async function giveBackRateLimit(key: string): Promise<void> {
  const bucket = store.get(key);
  // In memory only when the shared counter was unavailable: the use was then counted there.
  if (bucket && bucket.resetAt > Date.now()) {
    bucket.count = Math.max(0, bucket.count - 1);
    return;
  }

  const cfg = getUpstashConfig();
  if (cfg) await sendToUpstash(cfg, "DECR", key);
  else if (isPostgresRateLimitEnabled()) await decrementPostgresCounter(key);
}

export type RateLimitUsage = {
  limit: number;
  used: number;
  remaining: number;
  resetsInSeconds: number;
};

/**
 * Reads a counter without using it, to show how much is left. Returns null when the count
 * cannot be read: callers then show no number rather than a wrong one. In production that is
 * whenever neither Upstash nor the Postgres counter can answer, even with the in-memory fallback
 * on, because another instance may have done the counting (why the search counter stayed at 20).
 */
export async function peekRateLimit(input: { key: string; max: number; windowMs: number }): Promise<RateLimitUsage | null> {
  const toUsage = (count: number, resetsInMs: number): RateLimitUsage => ({
    limit: input.max,
    used: Math.min(count, input.max),
    remaining: Math.max(0, input.max - count),
    resetsInSeconds: Math.max(0, Math.ceil(resetsInMs / 1000)),
  });

  const cfg = getUpstashConfig();
  if (cfg) {
    try {
      const redisKey = `quill:ratelimit:${input.key}`;
      const res = await fetch(`${cfg.url}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
        body: JSON.stringify([
          ["GET", redisKey],
          ["PTTL", redisKey],
        ]),
        cache: "no-store",
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) throw new Error(`Upstash returned ${res.status}`);
      const payload = (await res.json()) as UpstashPipelineResponse;
      const [count, pttl] = payload.result ?? [];
      const used = Number(count?.result ?? 0);
      const ttl = Number(pttl?.result ?? -2);
      return toUsage(Number.isFinite(used) ? used : 0, ttl > 0 ? ttl : 0);
    } catch (error) {
      console.warn("[rate-limit] could not read usage from Upstash:", errorForLog(error));
      if (IS_PRODUCTION || !ALLOW_IN_MEMORY_FALLBACK) return null;
    }
  } else if (isPostgresRateLimitEnabled()) {
    const counter = await readPostgresCounter(input.key);
    return counter ? toUsage(counter.count, counter.resetAt.getTime() - Date.now()) : null;
  } else if (IS_PRODUCTION || !ALLOW_IN_MEMORY_FALLBACK) {
    return null;
  }

  const existing = store.get(input.key);
  const now = Date.now();
  if (!existing || existing.resetAt <= now) return toUsage(0, 0);
  return toUsage(existing.count, existing.resetAt - now);
}
