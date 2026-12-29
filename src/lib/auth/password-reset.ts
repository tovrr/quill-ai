import { accountLink, buildAccountEmail, sendAfterResponse } from "@/lib/email/account-email";
import type { Email } from "@/lib/email/send";
import { getTranslator } from "@/lib/i18n/server";
import type { Locale, Translate } from "@/lib/i18n/translate";

const HOUR_MS = 60 * 60 * 1000;

/** How long a link works. The email says "one hour". */
export const RESET_LINK_SECONDS = 60 * 60;

/** Emails per account and per hour, so that nobody can fill a mailbox. */
const MAX_EMAILS = 3;

export function resetEmail({ to, link, locale, t }: { to: string; link: string; locale: Locale; t: Translate }): Email {
  return buildAccountEmail({
    to,
    link,
    locale,
    t,
    subject: t("Your link to choose a new Nirlo password"),
    intro: t("Someone asked for a new password for your Nirlo account. Use the link below to choose it. It works once, for one hour."),
    button: t("Choose a new password"),
    ignore: t("If you did not ask for this, ignore this email. Your password stays the same."),
  });
}

/** Better Auth calls this only when the account exists. */
export async function sendPasswordReset({ user, token, origin }: { user: { id: string; email: string }; token: string; origin: string }) {
  const { locale, t } = await getTranslator();
  sendAfterResponse({
    email: resetEmail({ to: user.email, link: accountLink(origin, "/reset-password", token), locale, t }),
    name: "password_reset",
    route: "/api/auth/request-password-reset",
    limits: [{ key: `password-reset:${user.id}`, max: MAX_EMAILS, windowMs: HOUR_MS }],
  });
}
