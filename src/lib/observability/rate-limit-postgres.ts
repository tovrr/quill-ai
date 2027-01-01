import { eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitCounters } from "@/db/schema";

// Rate limit counters kept in Postgres (table rate_limit_counter), so that every server
// instance counts in the same place when Upstash is not configured. Each call is one atomic
// statement, bounded in time like the Upstash call it replaces. Errors are returned as null:
// the caller then falls back to what it did before.

export type PostgresCount = { count: number; resetAt: Date };

/**
 * Room for a database that was asleep: its first answer can take a few seconds. The query is waited
 * for, never sent twice, as an increment sent again would count twice.
 */
export const POSTGRES_COUNTER_TIMEOUT_MS = 5000;
/** After a failure, this instance skips Postgres for this long before trying again. */
export const POSTGRES_COUNTER_BACKOFF_MS = 30_000;

let skipUntil = 0;

/** Postgres counters are used in production when a database is configured. */
export function isPostgresRateLimitEnabled(): boolean {
  return process.env.NODE_ENV === "production" && Boolean(process.env.DATABASE_URL?.trim());
}

/** Forgets a previous failure. */
export function resetPostgresCounterBackoff() {
  skipUntil = 0;
}

class CounterTimeoutError extends Error {
  constructor() {
    super("rate limit counter query timed out");
    this.name = "CounterTimeoutError";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CounterTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A short, non-secret code: the error name and, when it has one, the Postgres code (42P01...). */
function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]{1,10}$/.test(code) ? `${error.name}:${code}` : error.name;
}

function logFailure(event: string, error: unknown) {
  console.warn(JSON.stringify({ event, error: errorCode(error) }));
}

/** Runs one counter query with the time bound and the backoff. Null when skipped or failed. */
async function runCounterQuery<T>(event: string, query: () => Promise<T>): Promise<T | null> {
  if (Date.now() < skipUntil) return null;
  let running: Promise<T> | undefined;
  try {
    // Promise.resolve: a drizzle query runs each time it is awaited, and this one is awaited twice.
    running = Promise.resolve(query());
    return await withTimeout(running, POSTGRES_COUNTER_TIMEOUT_MS);
  } catch (error) {
    skipUntil = Date.now() + POSTGRES_COUNTER_BACKOFF_MS;
    logFailure(event, error);
    if (running && error instanceof CounterTimeoutError) endBackoffOnAnswer(running);
    return null;
  }
}

/** The answer comes after all: the database works again, so the next request need not be skipped. */
function endBackoffOnAnswer(running: Promise<unknown>) {
  running.then(resetPostgresCounterBackoff, () => {});
}

function windowEnd(windowMs: number) {
  return sql`now() + ${Math.max(1, Math.round(windowMs))} * interval '1 millisecond'`;
}

/** The upsert: +1, or back to 1 with a new window when the window has ended. */
export function incrementCounterQuery(key: string, windowMs: number) {
  const end = windowEnd(windowMs);
  const expired = sql`${rateLimitCounters.resetAt} <= now()`;
  return db
    .insert(rateLimitCounters)
    .values({ key, count: 1, resetAt: end })
    .onConflictDoUpdate({
      target: rateLimitCounters.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimitCounters.count} + 1 END`,
        resetAt: sql`CASE WHEN ${expired} THEN ${end} ELSE ${rateLimitCounters.resetAt} END`,
      },
    })
    .returning({ count: rateLimitCounters.count, resetAt: rateLimitCounters.resetAt });
}

/** The read: only a counter whose window has not ended. */
export function readCounterQuery(key: string) {
  return db
    .select({ count: rateLimitCounters.count, resetAt: rateLimitCounters.resetAt })
    .from(rateLimitCounters)
    .where(sql`${rateLimitCounters.key} = ${key} AND ${rateLimitCounters.resetAt} > now()`)
    .limit(1);
}

/** Takes one back from a counter whose window has not ended. */
export function decrementCounterQuery(key: string) {
  return db
    .update(rateLimitCounters)
    .set({ count: sql`GREATEST(${rateLimitCounters.count} - 1, 0)` })
    .where(sql`${rateLimitCounters.key} = ${key} AND ${rateLimitCounters.resetAt} > now()`)
    .returning({ key: rateLimitCounters.key });
}

/** Deletes one counter: the next increment starts a new window. */
export function deleteCounterQuery(key: string) {
  return db.delete(rateLimitCounters).where(eq(rateLimitCounters.key, key)).returning({ key: rateLimitCounters.key });
}

/** The counters and budget reservations of one user: their keys hold the user id, a random text. */
export function deleteCountersOfUserQuery(userId: string) {
  return db.delete(rateLimitCounters).where(sql`strpos(${rateLimitCounters.key}, ${userId}) > 0`);
}

/** Counters whose window ended before this time are deleted by the hourly purge. */
export function rateLimitPurgeCutoff(now: Date): Date {
  return new Date(now.getTime() - 86_400_000);
}

export function purgeCountersQuery(now: Date) {
  return db
    .delete(rateLimitCounters)
    .where(lt(rateLimitCounters.resetAt, rateLimitPurgeCutoff(now)))
    .returning({ key: rateLimitCounters.key });
}

/**
 * Adds one to the counter and returns the new count. A counter whose window has ended starts
 * again at 1 with a new window.
 */
export async function incrementPostgresCounter(key: string, windowMs: number): Promise<PostgresCount | null> {
  const rows = await runCounterQuery("rate_limit.postgres_failed", () => incrementCounterQuery(key, windowMs));
  const row = rows?.[0];
  return row ? { count: Number(row.count), resetAt: new Date(row.resetAt) } : null;
}

/** Reads the counter without changing it. An ended window, or no row, counts as 0. */
export async function readPostgresCounter(key: string): Promise<PostgresCount | null> {
  const rows = await runCounterQuery("rate_limit.postgres_read_failed", () => readCounterQuery(key));
  if (!rows) return null;
  const row = rows[0];
  return row ? { count: Number(row.count), resetAt: new Date(row.resetAt) } : { count: 0, resetAt: new Date() };
}

/** Takes one back from the counter. False when it could not be done: the one stays counted. */
export async function decrementPostgresCounter(key: string): Promise<boolean> {
  return (await runCounterQuery("rate_limit.postgres_decrement_failed", () => decrementCounterQuery(key))) !== null;
}

/** Deletes one counter. False when it could not be done: the counter then ends with its window. */
export async function deletePostgresCounter(key: string): Promise<boolean> {
  return (await runCounterQuery("rate_limit.postgres_delete_failed", () => deleteCounterQuery(key))) !== null;
}

/**
 * Deletes counters whose window ended more than a day ago. Returns the number of rows deleted,
 * or null when the delete failed. Never throws: the cron carries on.
 */
export async function purgeExpiredRateLimitCounters(now: Date = new Date()): Promise<number | null> {
  try {
    const deleted = await purgeCountersQuery(now);
    return deleted.length;
  } catch (error) {
    logFailure("rate_limit.purge_failed", error);
    return null;
  }
}
