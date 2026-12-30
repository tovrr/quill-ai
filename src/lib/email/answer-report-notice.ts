import { REPORT_REASONS, type ReportReason } from "@/lib/chat/answer-report";
import { countAnswerReports } from "@/lib/data/answer-reports";
import { isEmailConfigured, sendEmail, type Email } from "@/lib/email/send";
import { checkRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";

const HOUR_MS = 60 * 60 * 1000;
/**
 * One email at most for each part of the day (from 0, 6, 12 and 18 h UTC), so 4 a day whatever is
 * reported. They come out of the 30 emails that the confirmations leave free (MAX_EMAILS_PER_DAY):
 * counting them there would take the place of a confirmation.
 */
const PERIOD_MS = 6 * HOUR_MS;

const REASONS_FR: Record<ReportReason, string> = {
  offensive: "Haineux ou choquant",
  sexual: "Contenu sexuel",
  dangerous: "Violent ou dangereux",
  misleading: "Trompeur ou frauduleux",
  other: "Autre chose",
};

/** For us, in French: numbers only, never the reported answer nor who reported it. */
export function answerReportNotice(counts: Partial<Record<ReportReason, number>>): Email {
  const reasons = REPORT_REASONS.filter((reason) => counts[reason]);
  const total = reasons.reduce((sum, reason) => sum + (counts[reason] ?? 0), 0);
  const subject = `Alerte automatique de nirlo.app : ${total === 1 ? "1 réponse signalée" : `${total} réponses signalées`}`;
  const lines = [
    "Cet e-mail est envoyé par le site nirlo.app quand quelqu'un utilise le bouton « Signaler » sous une réponse de l'IA.",
    `Reçu ces dernières heures : ${reasons.map((reason) => `${REASONS_FR[reason]} (${counts[reason]})`).join(", ")}.`,
    "À faire : lire les réponses signalées dans la base du site, table answer_report. Elles sont supprimées après 90 jours.",
  ];
  return { to: "support@nirlo.app", subject, text: lines.join("\n\n"), html: lines.map((line) => `<p>${line}</p>`).join("\n") };
}

/**
 * Part of the hourly cron: one email for the reports of the last full period, or none without a
 * report. A failure lets the next hour try again. Never throws.
 */
export async function sendAnswerReportNotice(now: Date = new Date()): Promise<void> {
  if (!isEmailConfigured()) return;
  const end = new Date(Math.floor(now.getTime() / PERIOD_MS) * PERIOD_MS);
  const key = `answer-report-notice:${end.toISOString()}`;
  let taken = false;
  try {
    const counts = await countAnswerReports(new Date(end.getTime() - PERIOD_MS), end);
    if (Object.keys(counts).length === 0) return;
    taken = (await checkRateLimit({ key, max: 1, windowMs: 24 * HOUR_MS })).allowed;
    if (taken) await sendEmail(answerReportNotice(counts));
  } catch (error) {
    // Only the name, as everywhere a report is handled.
    console.warn(JSON.stringify({ event: "answer_report.notice_failed", error: error instanceof Error ? error.name : "unknown" }));
    if (taken) await releaseRateLimit(key);
  }
}
