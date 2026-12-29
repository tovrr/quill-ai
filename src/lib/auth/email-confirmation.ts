import { APIError } from "better-auth/api";
import { NEW_ACCOUNTS } from "@/lib/auth/sign-in-limits";
import { accountLink, buildAccountEmail, sendAfterResponse } from "@/lib/email/account-email";
import { EMAILS_PER_DAY, type Email } from "@/lib/email/send";
import { getTranslator } from "@/lib/i18n/server";
import type { Locale, Translate } from "@/lib/i18n/translate";
import { getClientIp } from "@/lib/observability/logging";
import { peekRateLimit } from "@/lib/observability/rate-limit";

const HOUR_MS = 60 * 60 * 1000;

/** How long a link works. The email says "24 hours". */
export const CONFIRM_LINK_SECONDS = 24 * 60 * 60;

/** Emails per account and per hour. The screen says it (ConfirmEmailNotice). */
const MAX_EMAILS = 3;
/** Emails per network address and per day: one for each account it may create, and as many asked for again. */
const MAX_EMAILS_PER_IP = 2 * NEW_ACCOUNTS.max;

/** Emails of all accounts in a day, fewer than the service sends. */
export const MAX_EMAILS_PER_DAY = EMAILS_PER_DAY - 30;

/** Confirmation emails left in the day when we are told, once: a fifth of them. */
const NOTICE_REMAINING = Math.floor(MAX_EMAILS_PER_DAY / 5);

/** For us, in French, without any address of a person. */
function limitNotice(): Email {
  const subject = "Nirlo : la limite d’e-mails de confirmation du jour approche";
  const lines = [
    `${MAX_EMAILS_PER_DAY - NOTICE_REMAINING} e-mails de confirmation sont partis aujourd’hui, sur ${MAX_EMAILS_PER_DAY}.`,
    "Une fois la limite atteinte, les nouveaux comptes devront attendre demain (minuit UTC) pour confirmer leur adresse. La connexion et les e-mails de mot de passe continuent.",
    "À faire : regarder les envois dans Resend. Si ce sont de vraies inscriptions, passer à une offre plus grande, puis changer EMAILS_PER_DAY dans le code.",
  ];
  return { to: "support@nirlo.app", subject, text: lines.join("\n\n"), html: lines.map((line) => `<p>${line}</p>`).join("\n") };
}

const dayLimit = () => ({
  key: `email-confirmation-day:${new Date().toISOString().slice(0, 10)}`,
  max: MAX_EMAILS_PER_DAY,
  windowMs: 24 * HOUR_MS,
});

/**
 * Part of the `before` hook of src/lib/auth/server.ts. Says that no link can be sent again today,
 * whoever asks: the answer tells nothing about an account. A count that cannot be read refuses nobody.
 */
export async function beforeConfirmationResend({ path }: { path?: string }): Promise<void> {
  if (path !== "/send-verification-email") return;
  if ((await peekRateLimit(dayLimit()))?.remaining !== 0) return;
  throw new APIError("TOO_MANY_REQUESTS", { message: "We cannot send more confirmation emails today. Try again tomorrow." });
}

export function confirmationEmail({ to, link, locale, t }: { to: string; link: string; locale: Locale; t: Translate }): Email {
  return buildAccountEmail({
    to,
    link,
    locale,
    t,
    subject: t("Confirm your email address for Nirlo"),
    intro: t("Someone created a Nirlo account with this address. If it was you, confirm the address with the link below. It works for 24 hours."),
    button: t("Confirm my address"),
    ignore: t("If you did not create this account, ignore this email and do not confirm."),
  });
}

/** Called by Better Auth at sign-up, and when the user asks for a new link. */
export async function sendEmailConfirmation({
  user,
  token,
  origin,
  request,
}: {
  user: { id: string; email: string };
  token: string;
  origin: string;
  request?: Request;
}) {
  const { locale, t } = await getTranslator();
  const ip = request ? getClientIp(request) : "unknown";
  sendAfterResponse({
    email: confirmationEmail({ to: user.email, link: accountLink(origin, "/verify-email", token), locale, t }),
    name: "email_confirmation",
    route: "/api/auth/send-verification-email",
    limits: [
      { key: `email-confirmation:${user.id}`, max: MAX_EMAILS, windowMs: HOUR_MS },
      { key: `email-confirmation-ip:${ip}`, max: MAX_EMAILS_PER_IP, windowMs: 24 * HOUR_MS },
      // Last, so that an email refused above does not use it.
      { ...dayLimit(), notice: { remaining: NOTICE_REMAINING, email: limitNotice() } },
    ],
  });
}
