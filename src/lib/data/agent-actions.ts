import { desc, eq } from "drizzle-orm";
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
