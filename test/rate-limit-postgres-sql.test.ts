import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The SQL of the Postgres counters (rate-limit-postgres.ts), and how a failure, a timeout and
// the backoff behave. The queries are built by the real drizzle; db.insert/select/delete are
// replaced only where a result or an error is needed.

const failing = vi.hoisted(() => ({ mode: "real" as "real" | "reject" | "hang" | "slow" | "rows", rows: [] as unknown[], delayMs: 0, sent: 0 }));

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  const wrap = <T extends object>(builder: T): T =>
    new Proxy(builder, {
      get(target, prop, receiver) {
        if (prop === "then" && failing.mode !== "real") {
          failing.sent += 1;
          const { rows, delayMs } = failing;
          const outcome =
            failing.mode === "slow"
              ? new Promise((resolve) => setTimeout(() => resolve(rows), delayMs))
              : failing.mode === "reject"
              ? Promise.reject(Object.assign(new Error("relation does not exist"), { code: "42P01" }))
              : failing.mode === "hang"
                ? new Promise(() => {})
                : Promise.resolve(failing.rows);
          return outcome.then.bind(outcome);
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function"
          ? (...args: unknown[]) => {
              const result = value.apply(target, args);
              return result && typeof result === "object" ? wrap(result) : result;
            }
          : value;
      },
    });
  return { ...actual, db: wrap(actual.db) };
});

import {
  POSTGRES_COUNTER_BACKOFF_MS,
  POSTGRES_COUNTER_TIMEOUT_MS,
  deleteCounterQuery,
  deleteCountersOfUserQuery,
  deletePostgresCounter,
  incrementCounterQuery,
  incrementPostgresCounter,
  purgeCountersQuery,
  decrementCounterQuery,
  purgeExpiredRateLimitCounters,
  rateLimitPurgeCutoff,
  readCounterQuery,
  readPostgresCounter,
  resetPostgresCounterBackoff,
} from "@/lib/observability/rate-limit-postgres";

beforeEach(() => {
  failing.mode = "real";
  failing.rows = [];
  failing.sent = 0;
  resetPostgresCounterBackoff();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("counter SQL", () => {
  it("upserts: +1, or back to 1 with a new window once the window has ended", () => {
    const { sql, params } = incrementCounterQuery("k", 60_000).toSQL();
    expect(sql).toBe(
      'insert into "rate_limit_counter" ("key", "count", "resetAt") values ($1, $2, now() + $3 * interval \'1 millisecond\') ' +
        'on conflict ("key") do update set ' +
        '"count" = CASE WHEN "rate_limit_counter"."resetAt" <= now() THEN 1 ELSE "rate_limit_counter"."count" + 1 END, ' +
        '"resetAt" = CASE WHEN "rate_limit_counter"."resetAt" <= now() THEN now() + $4 * interval \'1 millisecond\' ELSE "rate_limit_counter"."resetAt" END ' +
        'returning "count", "resetAt"',
    );
    expect(params).toEqual(["k", 1, 60_000, 60_000]);
  });

  it("reads only a counter whose window has not ended", () => {
    const { sql, params } = readCounterQuery("k").toSQL();
    expect(sql).toBe(
      'select "count", "resetAt" from "rate_limit_counter" where "rate_limit_counter"."key" = $1 AND "rate_limit_counter"."resetAt" > now() limit $2',
    );
    expect(params).toEqual(["k", 1]);
  });

  it("takes one back from a counter whose window has not ended, never under 0", () => {
    const { sql, params } = decrementCounterQuery("k").toSQL();
    expect(sql).toBe(
      'update "rate_limit_counter" set "count" = GREATEST("rate_limit_counter"."count" - 1, 0) where "rate_limit_counter"."key" = $1 AND "rate_limit_counter"."resetAt" > now() returning "key"',
    );
    expect(params).toEqual(["k"]);
  });

  it("deletes one counter by its key", () => {
    const { sql, params } = deleteCounterQuery("k").toSQL();
    expect(sql).toBe('delete from "rate_limit_counter" where "rate_limit_counter"."key" = $1 returning "key"');
    expect(params).toEqual(["k"]);
  });

  it("purges counters whose window ended more than a day ago", () => {
    const now = new Date("2026-12-19T12:00:00Z");
    expect(rateLimitPurgeCutoff(now).toISOString()).toBe("2026-12-18T12:00:00.000Z");
    const { sql } = purgeCountersQuery(now).toSQL();
    expect(sql).toBe('delete from "rate_limit_counter" where "rate_limit_counter"."resetAt" < $1 returning "key"');
  });
});

describe("counter results and failures", () => {
  it("says whether a counter could be deleted, and never throws", async () => {
    failing.mode = "rows";
    expect(await deletePostgresCounter("k")).toBe(true);
    failing.mode = "reject";
    expect(await deletePostgresCounter("k")).toBe(false);
  });

  it("returns the new count", async () => {
    failing.mode = "rows";
    const resetAt = new Date("2026-12-20T00:00:00Z");
    failing.rows = [{ count: 3, resetAt }];
    expect(await incrementPostgresCounter("k", 60_000)).toEqual({ count: 3, resetAt });
  });

  it("reads no row, or an ended window, as 0", async () => {
    failing.mode = "rows";
    failing.rows = [];
    expect(await readPostgresCounter("k")).toMatchObject({ count: 0 });
  });

  it("returns null on an error and logs a short code, without the message", async () => {
    failing.mode = "reject";
    expect(await incrementPostgresCounter("k", 60_000)).toBeNull();
    const logged = vi.mocked(console.warn).mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain('"error":"Error:42P01"');
    expect(logged).not.toContain("relation does not exist");
  });

  it("gives up after the time budget, then skips Postgres during the backoff", async () => {
    vi.useFakeTimers();
    failing.mode = "hang";
    const pending = incrementPostgresCounter("k", 60_000);
    await vi.advanceTimersByTimeAsync(POSTGRES_COUNTER_TIMEOUT_MS);
    expect(await pending).toBeNull();
    expect(String(vi.mocked(console.warn).mock.calls[0]?.[0])).toContain("CounterTimeoutError");

    // During the backoff the query is not even tried: an answer that would succeed is ignored.
    failing.mode = "rows";
    failing.rows = [{ count: 1, resetAt: new Date() }];
    expect(await incrementPostgresCounter("k", 60_000)).toBeNull();

    vi.advanceTimersByTime(POSTGRES_COUNTER_BACKOFF_MS);
    expect(await incrementPostgresCounter("k", 60_000)).toMatchObject({ count: 1 });
  });

  it("waits for a database that takes a few seconds to answer, and counts once", async () => {
    vi.useFakeTimers();
    Object.assign(failing, { mode: "slow", delayMs: 3_000, rows: [{ count: 1, resetAt: new Date() }] });
    const pending = incrementPostgresCounter("k", 60_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await pending).toMatchObject({ count: 1 });
    expect(failing.sent).toBe(1);
  });

  it("uses the counter again as soon as a late answer shows that the database works", async () => {
    vi.useFakeTimers();
    Object.assign(failing, { mode: "slow", delayMs: POSTGRES_COUNTER_TIMEOUT_MS + 1_000, rows: [{ count: 1, resetAt: new Date() }] });
    const pending = incrementPostgresCounter("k", 60_000);
    await vi.advanceTimersByTimeAsync(POSTGRES_COUNTER_TIMEOUT_MS);
    expect(await pending).toBeNull();
    failing.mode = "rows";
    expect(await incrementPostgresCounter("k", 60_000)).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await incrementPostgresCounter("k", 60_000)).toMatchObject({ count: 1 });
    expect(failing.sent).toBe(2);
  });

  it("purge returns the number deleted, or null on an error", async () => {
    failing.mode = "rows";
    failing.rows = [{ key: "a" }, { key: "b" }];
    expect(await purgeExpiredRateLimitCounters()).toBe(2);
    failing.mode = "reject";
    expect(await purgeExpiredRateLimitCounters()).toBeNull();
  });
});

describe("account deletion", () => {
  it("deletes the counters whose key holds the user id, with the id as a parameter", () => {
    const { sql, params } = deleteCountersOfUserQuery("user_%1").toSQL();
    expect(sql).toContain(`delete from "rate_limit_counter" where strpos("rate_limit_counter"."key", $1) > 0`);
    expect(params).toEqual(["user_%1"]);
  });
});
