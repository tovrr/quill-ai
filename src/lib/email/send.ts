/**
 * The one place that sends an email, through Resend's HTTP API. Another provider is another
 * request here; nothing else changes.
 */

export type Email = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where "Reply" writes, when it is not the sender. */
  replyTo?: string;
};

/** Emails the service sends in a day, which starts at midnight UTC. Change it with the plan. */
export const EMAILS_PER_DAY = 100;

const TIMEOUT_MS = 10_000;

function config(): { apiKey: string; from: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

/** False until RESEND_API_KEY and EMAIL_FROM are both set. */
export function isEmailConfigured(): boolean {
  return config() !== null;
}

/** Throws when the provider did not accept the email. The error never holds the address or the text. */
export async function sendEmail(email: Email): Promise<void> {
  const settings = config();
  if (!settings) throw new Error("email_not_configured");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: settings.from,
      to: [email.to],
      subject: email.subject,
      text: email.text,
      html: email.html,
      ...(email.replyTo ? { reply_to: email.replyTo } : {}),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`email_refused_${res.status}`);
}
