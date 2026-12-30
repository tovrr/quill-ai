import { and, count, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { answerReports } from "@/db/schema";
import { ANSWER_REPORT_RETENTION_DAYS, type ReportReason } from "@/lib/chat/answer-report";

/**
 * An email announces new reports (src/lib/email/answer-report-notice.ts), without their text: the owner reads the table in the database console, at least once
 * within the retention (ANSWER_REPORT_RETENTION_DAYS):
 * SELECT "createdAt", "reason", "answer" FROM "answer_report" ORDER BY "createdAt" DESC;
 */
export async function saveAnswerReport(report: {
  userId: string | null;
  reason: ReportReason;
  answer: string;
}): Promise<void> {
  await db.insert(answerReports).values({ ...report, createdAt: new Date() });
}

/** How many reports came for each reason, from `start` up to `end`. A reason without a report is absent. */
export async function countAnswerReports(start: Date, end: Date): Promise<Partial<Record<ReportReason, number>>> {
  const rows = await db
    .select({ reason: answerReports.reason, total: count() })
    .from(answerReports)
    .where(and(gte(answerReports.createdAt, start), lt(answerReports.createdAt, end)))
    .groupBy(answerReports.reason);
  return Object.fromEntries(rows.map(({ reason, total }) => [reason, total]));
}

export function answerReportsCutoff(now: Date): Date {
  return new Date(now.getTime() - ANSWER_REPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Deletes the reports past their retention. Returns how many, or null on a failure. Never throws. */
export async function purgeOldAnswerReports(now: Date = new Date()): Promise<number | null> {
  try {
    const deleted = await db
      .delete(answerReports)
      .where(lt(answerReports.createdAt, answerReportsCutoff(now)))
      .returning({ id: answerReports.id });
    return deleted.length;
  } catch (error) {
    console.warn(
      JSON.stringify({ event: "answer_report.purge_failed", error: error instanceof Error ? error.name : "unknown" }),
    );
    return null;
  }
}
