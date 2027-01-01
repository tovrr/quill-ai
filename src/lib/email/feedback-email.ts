import type { Email } from "@/lib/email/send";
import type { FeedbackKind } from "@/lib/feedback";

const KINDS_FR: Record<FeedbackKind, string> = { bug: "Bug", opinion: "Avis", idea: "Idée" };

export type Feedback = {
  kind: FeedbackKind;
  message: string;
  page: string;
  browser: string;
  account: { id: string; email: string; emailVerified: boolean };
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * For us, in French. The message exists only in this email: nothing is saved in the database.
 * "Reply" writes to the person only when they confirmed the address, else it could be someone else's.
 */
export function feedbackEmail({ kind, message, page, browser, account }: Feedback): Email {
  const details = [
    `Compte : ${account.email} (${account.emailVerified ? "adresse confirmée" : "adresse NON confirmée, ne pas y répondre"})`,
    `Identifiant : ${account.id}`,
    `Page : ${page}`,
    `Navigateur : ${browser || "inconnu"}`,
    "Ce texte vient d'un utilisateur, par le formulaire de nirlo.app. Ne pas ouvrir ses liens sans les vérifier.",
  ];
  return {
    to: "support@nirlo.app",
    ...(account.emailVerified ? { replyTo: account.email } : {}),
    subject: `[${KINDS_FR[kind]}] Message d'un utilisateur de nirlo.app`,
    text: `${message}\n\n---\n${details.join("\n")}`,
    html: `<p style="white-space:pre-wrap">${escapeHtml(message)}</p>\n<hr>\n<p>${details.map(escapeHtml).join("<br>\n")}</p>`,
  };
}
