import { after } from "next/server";
import { sendEmail, type Email } from "@/lib/email/send";
import type { Locale, Translate } from "@/lib/i18n/translate";
import { reportServerError } from "@/lib/observability/error-reporting";
import { checkRateLimit } from "@/lib/observability/rate-limit";

/**
 * A link of an account email. The token is in the fragment, which a browser never sends: opening the
 * link leaves it out of the server logs and of the Referer header. The page removes it once read
 * (`useLinkToken`), then sends it to Better Auth: in the body for a new password, in the address of
 * the request to confirm an email address.
 */
export function accountLink(origin: string, page: "/reset-password" | "/verify-email", token: string): string {
  return `${origin}${page}#token=${encodeURIComponent(token)}`;
}

type Content = {
  to: string;
  subject: string;
  intro: string;
  button: string;
  ignore: string;
  link: string;
  locale: Locale;
  t: Translate;
};

/** An email with one button, in its text and HTML versions. Every value but the link is a text of ours. */
export function buildAccountEmail({ to, subject, intro, button, ignore, link, locale, t }: Content): Email {
  const copy = t("If the button does not work, copy this address into your browser:");
  const p = (content: string, color = "#18181b") =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:${color}">${content}</p>`;
  return {
    to,
    subject,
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

type Limit = {
  key: string;
  max: number;
  windowMs: number;
  /** An email to us when exactly this many are left. The count is shared, so one request only sees that number. */
  notice?: { remaining: number; email: Email };
};

/**
 * Sends the email after the response, unless one of the limits is reached. A failure is only
 * logged: neither the time taken nor the answer tells whether an address has an account.
 */
export function sendAfterResponse({ email, name, route, limits }: { email: Email; name: string; route: string; limits: Limit[] }) {
  after(async () => {
    try {
      const notices: Email[] = [];
      for (const { notice, ...limit } of limits) {
        const { allowed, remaining } = await checkRateLimit(limit);
        if (!allowed) {
          console.warn(JSON.stringify({ event: `${name}.limited` }));
          return;
        }
        if (notice && notice.remaining === remaining) notices.push(notice.email);
      }
      // Each on its own: the notice leaves even when the email of the person is refused.
      for (const each of [email, ...notices]) {
        await sendEmail(each).catch((error: unknown) => reportServerError({ source: "api", route, error }));
      }
    } catch (error) {
      await reportServerError({ source: "api", route, error });
    }
  });
}
