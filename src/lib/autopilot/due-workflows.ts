import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { autopilotWorkflows } from "@/db/schema";

/**
 * The workflows one cron pass runs. Places are limited, so they are shared between accounts: the
 * oldest due workflow of each account comes first, then the second of each, and so on. An account
 * with many workflows cannot hold back the others.
 */
export function dueWorkflowsQuery(now: Date, limit: number) {
  const turn = sql`row_number() OVER (PARTITION BY ${autopilotWorkflows.userId} ORDER BY ${autopilotWorkflows.nextRunAt}, ${autopilotWorkflows.id})`;
  return db
    .select()
    .from(autopilotWorkflows)
    .where(
      and(
        eq(autopilotWorkflows.status, "active"),
        isNotNull(autopilotWorkflows.nextRunAt),
        lte(autopilotWorkflows.nextRunAt, now),
      ),
    )
    .orderBy(turn, asc(autopilotWorkflows.nextRunAt))
    .limit(limit);
}
