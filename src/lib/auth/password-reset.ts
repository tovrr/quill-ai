import { after } from "next/server";
import { sendEmail, type Email } from "@/lib/email/send";
import { getTranslator } from "@/lib/i18n/server";
import type { Locale, Translate } from "@/lib/i18n/translate";
import { reportServerError } from "@/lib/observability/error-reporting";
import { checkRateLimit } from "@/lib/observability/rate-limit";

/** How long a link works. The email says "one hour". */
export const RESET_LINK_SECONDS = 60 * 60;

/** Emails per account and per hour, so that nobody can fill a mailbox. */
const MAX_EMAILS = 3;

/**
 * The page that asks for the new password. The token is in the fragment, which a browser never
 * sends: it stays out of the server logs and of the Referer header. The page removes it once read.
 */
export function resetLink(origin: string, token: string): string {
  return `${origin}/reset-password#token=${encodeURIComponent(token)}`;
}

export function resetEmail({ to, link, locale, t }: { to: string; link: string; locale: Locale; t: Translate }): Email {
  const intro = t("Someone asked for a new password for your Nirlo account. Use the link below to choose it. It works once, for one hour.");
  const button = t("Choose a new password");
  const copy = t("If the button does not work, copy this address into your browser:");
  const ignore = t("If you did not ask for this, ignore this email. Your password stays the same.");
  const p = (content: string, color = "#18181b") =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:${color}">${content}</p>`;
  return {
    to,
    subject: t("Your link to choose a new Nirlo password"),
    text: [intro, link, ignore, "Nirlo\nsupport@nirlo.app"].join("\n\n"),
    html: `<!DOCTYPE html>
<html lang="${locale}">
<body style="margin:0;padding:24px;background:#ffffff;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:480px;margin:0 auto">
${p("<strong>Nirlo</strong>")}
${p(intro)}
${p(`<a href="${link}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#dc2626;color:#ffffff;font-weight:bold;text-decoration:none">${button}</a>`)}
${p(`${copy}<br><a href="${link}" style="color:#dc2626;word-break:break-all">${link}</a>`, "#52525b")}
${p(ignore, "#52525b")}
${p("support@nirlo.app", "#52525b")}
</div>
</body>
</html>`,
  };
}

/**
 * Better Auth calls this only when the account exists. The email leaves after the response, and a
 * failure is only logged: neither the time taken nor the answer tells whether an address has an account.
 */
export async function sendPasswordReset({ user, token, origin }: { user: { id: string; email: string }; token: string; origin: string }) {
  // The language is read now: the request is over when `after` runs.
  const { locale, t } = await getTranslator();
  after(async () => {
    try {
      const limit = await checkRateLimit({ key: `password-reset:${user.id}`, max: MAX_EMAILS, windowMs: 60 * 60 * 1000 });
      if (!limit.allowed) {
        console.warn(JSON.stringify({ event: "password_reset.limited" }));
        return;
      }
      await sendEmail(resetEmail({ to: user.email, link: resetLink(origin, token), locale, t }));
    } catch (error) {
      await reportServerError({ source: "api", route: "/api/auth/request-password-reset", error });
    }
  });
}
