import { and, desc, eq, lt, ne, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { agentActionLogs } from "@/db/schema";
import type { ActionLogRow } from "@/lib/agent/action-log";

/** Rows the CSV export returns at most. */
export const AGENT_ACTIONS_EXPORT_LIMIT = 1000;

/** Up to `limit` rows of two lists, newest first: half for each, or more when the other is short. */
export function shareRows(others: ActionLogRow[], claudeCode: ActionLogRow[], limit: number): ActionLogRow[] {
  const kept = others.slice(0, Math.max(Math.ceil(limit / 2), limit - claudeCode.length));
  return [...kept, ...claudeCode.slice(0, limit - kept.length)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/**
 * The user's most recent agent actions, newest first. Null when the log cannot be read (for
 * example before the table is created): callers show it as unavailable.
 *
 * Claude Code can log a thousand actions in a day, so it gets half of the limit at most when the
 * other actions need the rest: approvals, account changes and Autopilot stay in view.
 */
export async function listAgentActions(userId: string, limit: number): Promise<ActionLogRow[] | null> {
  try {
    const newest = (source: SQL) =>
      db
        .select()
        .from(agentActionLogs)
        .where(and(eq(agentActionLogs.userId, userId), source))
        .orderBy(desc(agentActionLogs.createdAt))
        .limit(limit) as unknown as Promise<ActionLogRow[]>;
    const [others, claudeCode] = await Promise.all([
      newest(ne(agentActionLogs.source, "claude-code")),
      newest(eq(agentActionLogs.source, "claude-code")),
    ]);
    return shareRows(others, claudeCode, limit);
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
