import { lt } from "drizzle-orm";
import { db } from "@/db";
import { answerReports } from "@/db/schema";
import { ANSWER_REPORT_RETENTION_DAYS, type ReportReason } from "@/lib/chat/answer-report";

export async function saveAnswerReport(report: {
  userId: string | null;
  reason: ReportReason;
  answer: string;
}): Promise<void> {
  await db.insert(answerReports).values({ ...report, createdAt: new Date() });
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
