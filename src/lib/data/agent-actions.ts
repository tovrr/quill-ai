import { desc, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { agentActionLogs } from "@/db/schema";
import type { ActionLogRow } from "@/lib/agent/action-log";

/** Rows the CSV export returns at most. */
export const AGENT_ACTIONS_EXPORT_LIMIT = 1000;

/**
 * The user's most recent agent actions, newest first. Null when the log cannot be read (for
 * example before the table is created): callers show it as unavailable.
 */
export async function listAgentActions(userId: string, limit: number): Promise<ActionLogRow[] | null> {
  try {
    const rows = await db
      .select()
      .from(agentActionLogs)
      .where(eq(agentActionLogs.userId, userId))
      .orderBy(desc(agentActionLogs.createdAt))
      .limit(limit);
    return rows as ActionLogRow[];
  } catch (error) {
    console.warn(
      JSON.stringify({ event: "agent_action_log.read_failed", error: error instanceof Error ? error.name : "unknown" }),
    );
    return null;
  }
}

/** Days an agent action is kept. Older rows are deleted by the daily cron (purgeOldAgentActions). */
export const AGENT_ACTIONS_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The oldest createdAt that is kept: rows created before it are purged. */
export function agentActionsCutoff(now: Date, retentionDays = AGENT_ACTIONS_RETENTION_DAYS): Date {
  return new Date(now.getTime() - retentionDays * DAY_MS);
}

/**
 * Deletes the agent actions older than the retention period, for every user. Returns the
 * number of rows deleted, or null when the delete failed (for example before the table is
 * created). Never throws: the daily cron carries on with its other work.
 */
export async function purgeOldAgentActions(now: Date = new Date()): Promise<number | null> {
  try {
    const deleted = await db
      .delete(agentActionLogs)
      .where(lt(agentActionLogs.createdAt, agentActionsCutoff(now)))
      .returning({ id: agentActionLogs.id });
    return deleted.length;
  } catch (error) {
    console.warn(
      JSON.stringify({ event: "agent_action_log.purge_failed", error: error instanceof Error ? error.name : "unknown" }),
    );
    return null;
  }
}
