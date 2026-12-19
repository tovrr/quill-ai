import { lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitCounters } from "@/db/schema";

// Rate limit counters kept in Postgres (table rate_limit_counter), so that every server
// instance counts in the same place when Upstash is not configured. Each call is one atomic
// statement. Errors are returned as null: the caller then falls back to what it did before.

export type PostgresCount = { count: number; resetAt: Date };

/** Postgres counters are used in production when a database is configured. */
export function isPostgresRateLimitEnabled(): boolean {
  return process.env.NODE_ENV === "production" && Boolean(process.env.DATABASE_URL?.trim());
}

function logFailure(event: string, error: unknown) {
  console.warn(JSON.stringify({ event, error: error instanceof Error ? error.name : "unknown" }));
}

/**
 * Adds one to the counter and returns the new count. A counter whose window has ended starts
 * again at 1 with a new window.
 */
export async function incrementPostgresCounter(key: string, windowMs: number): Promise<PostgresCount | null> {
  const windowEnd = sql`now() + ${Math.max(1, Math.round(windowMs))} * interval '1 millisecond'`;
  const expired = sql`${rateLimitCounters.resetAt} <= now()`;
  try {
    const rows = await db
      .insert(rateLimitCounters)
      .values({ key, count: 1, resetAt: windowEnd })
      .onConflictDoUpdate({
        target: rateLimitCounters.key,
        set: {
          count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimitCounters.count} + 1 END`,
          resetAt: sql`CASE WHEN ${expired} THEN ${windowEnd} ELSE ${rateLimitCounters.resetAt} END`,
        },
      })
      .returning({ count: rateLimitCounters.count, resetAt: rateLimitCounters.resetAt });
    const row = rows[0];
    return row ? { count: Number(row.count), resetAt: new Date(row.resetAt) } : null;
  } catch (error) {
    logFailure("rate_limit.postgres_failed", error);
    return null;
  }
}

/** Reads the counter without changing it. An ended window counts as 0. */
export async function readPostgresCounter(key: string): Promise<PostgresCount | null> {
  try {
    const rows = await db
      .select({ count: rateLimitCounters.count, resetAt: rateLimitCounters.resetAt })
      .from(rateLimitCounters)
      .where(sql`${rateLimitCounters.key} = ${key} AND ${rateLimitCounters.resetAt} > now()`)
      .limit(1);
    const row = rows[0];
    return row ? { count: Number(row.count), resetAt: new Date(row.resetAt) } : { count: 0, resetAt: new Date() };
  } catch (error) {
    logFailure("rate_limit.postgres_read_failed", error);
    return null;
  }
}

/**
 * Deletes counters whose window ended more than a day ago. Returns the number of rows deleted,
 * or null when the delete failed. Never throws: the daily cron carries on.
 */
export async function purgeExpiredRateLimitCounters(now: Date = new Date()): Promise<number | null> {
  try {
    const cutoff = new Date(now.getTime() - 86_400_000);
    const deleted = await db
      .delete(rateLimitCounters)
      .where(lt(rateLimitCounters.resetAt, cutoff))
      .returning({ key: rateLimitCounters.key });
    return deleted.length;
  } catch (error) {
    logFailure("rate_limit.purge_failed", error);
    return null;
  }
}
