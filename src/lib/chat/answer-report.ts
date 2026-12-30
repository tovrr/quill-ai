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

/** How long a reached limit lasts: the hour, or the day. */
export type ReportWait = "later" | "tomorrow";

export type ReportResult = {
  /** False when the report was not saved, so that the window never thanks for a lost one. */
  sent: boolean;
  /** Set when the window was wrong about the account: nothing was saved, it must first say what is sent. */
  signedIn?: boolean;
  /** Set when a limit is reached: trying again now cannot work. */
  wait?: ReportWait;
};

/** `signedIn` is what the window told the user: the server saves the report only if it is true. */
export type SendReport = (answer: string, reason: ReportReason, signedIn: boolean) => Promise<ReportResult>;

export const sendAnswerReport: SendReport = async (answer, reason, signedIn) => {
  try {
    const response = await fetch("/api/answer-report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason, signedIn, answer: withoutInlineImages(answer).slice(0, REPORTED_ANSWER_MAX_CHARS) }),
    });
    if (response.status !== 409 && response.status !== 429) return { sent: response.ok };
    const refusal = (await response.json()) as { signedIn?: unknown; wait?: unknown };
    if (typeof refusal.signedIn === "boolean") return { sent: false, signedIn: refusal.signedIn };
    return refusal.wait === "later" || refusal.wait === "tomorrow" ? { sent: false, wait: refusal.wait } : { sent: false };
  } catch {
    return { sent: false };
  }
};
