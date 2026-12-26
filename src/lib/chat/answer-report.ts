import { withoutInlineImages } from "@/lib/chat/generated-images";
import type { Message } from "@/lib/i18n/translate";

/** Google Play asks that an answer of the AI can be reported without leaving the app. */
export const REPORT_REASONS = ["offensive", "sexual", "dangerous", "misleading", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, Message> = {
  offensive: "Hateful or offensive",
  sexual: "Sexual content",
  dangerous: "Violent or dangerous",
  misleading: "Misleading or fraudulent",
  other: "Something else",
};

/** Characters of the answer that are kept: enough to judge it. */
export const REPORTED_ANSWER_MAX_CHARS = 20_000;

/** Days a report is kept. Older ones are deleted by the hourly cron. The privacy page says it too. */
export const ANSWER_REPORT_RETENTION_DAYS = 90;

/** Sends the report. False when it was not saved, so that the window never thanks for a lost one. */
export type SendReport = (answer: string, reason: ReportReason) => Promise<boolean>;

export const sendAnswerReport: SendReport = async (answer, reason) => {
  try {
    const response = await fetch("/api/answer-report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason, answer: withoutInlineImages(answer).slice(0, REPORTED_ANSWER_MAX_CHARS) }),
    });
    return response.ok;
  } catch {
    return false;
  }
};
