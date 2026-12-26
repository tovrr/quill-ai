import type { Message } from "@/lib/i18n/translate";

/** Google Play asks that an answer of the AI can be reported without leaving the app. */
export const REPORT_REASONS = ["offensive", "sexual", "dangerous", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, Message> = {
  offensive: "Hateful or offensive",
  sexual: "Sexual content",
  dangerous: "Violent or dangerous",
  other: "Something else",
};

/** Sends the report. False when it was not saved, so that the window never thanks for a lost one. */
export type SendReport = (reason: ReportReason) => Promise<boolean>;
