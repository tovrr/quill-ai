import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmResult } from "@/components/auth/ConfirmEmailForm";
import { NoticeView } from "@/components/auth/ConfirmEmailNotice";
import { LocaleProvider } from "@/components/LocaleProvider";
import { resendOutcome } from "@/lib/auth/password-forms";
import { FR } from "@/lib/i18n/fr";

describe("the button that sends the confirmation again", () => {
  it("leads to the notice that fits the answer", () => {
    expect(resendOutcome(null)).toEqual({ state: "sent", error: "" });
    expect(resendOutcome({ code: "EMAIL_ALREADY_VERIFIED", message: "Email is already verified" })).toEqual({ state: "confirmed", error: "" });
    expect(resendOutcome({ message: "Too many requests. Please try again later." })).toEqual({
      state: "idle",
      error: "Too many requests. Please try again later.",
    });
    expect(resendOutcome({})).toEqual({ state: "idle", error: "Something went wrong. Check your connection and try again." });
  });
});

describe("the notice of an address to confirm", () => {
  const notice = (state: "idle" | "sending" | "sent", error = "") =>
    renderToStaticMarkup(
      <LocaleProvider messages={FR}>
        <NoticeView email="ana@example.com" state={state} error={error} onSend={() => {}} />
      </LocaleProvider>,
    );

  it("asks for the confirmation, and offers the link again", () => {
    expect(notice("idle")).toContain("Ouvrez le lien que nous envoyons à ana@example.com.");
    expect(notice("idle")).toContain("Renvoyer le lien");
    expect(notice("sending")).toMatch(/<button[^>]* disabled=""/);
  });

  it("says where to look once the link is sent again, without the button", () => {
    expect(notice("sent")).toContain("regardez dans vos courriers indésirables");
    expect(notice("sent")).not.toContain("<button");
  });

  it("shows why the link was not sent, and keeps the button", () => {
    const html = notice("idle", "Something went wrong. Check your connection and try again.");
    expect(html).toContain("text-quill-red");
    expect(html).not.toContain("Something went wrong");
    expect(html).toContain("Renvoyer le lien");
    expect(notice("idle", "We cannot send more confirmation emails today. Try again tomorrow.")).toContain(
      "Nous ne pouvons plus envoyer d’e-mails de confirmation aujourd’hui. Réessayez demain.",
    );
  });
});

describe("the page of the confirmation link", () => {
  it.each([
    ["done", "Votre adresse est confirmée."],
    ["expired", "Ce lien n’est pas valable ou a expiré."],
  ] as const)("shows the %s screen, with the way to Nirlo", (state, text) => {
    const html = renderToStaticMarkup(<LocaleProvider messages={FR}><ConfirmResult state={state} /></LocaleProvider>);
    expect(html).toContain(text);
    expect(html).toContain('href="/agent"');
  });
});
