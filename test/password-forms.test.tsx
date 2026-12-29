import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ResetResult } from "@/components/auth/ResetPasswordForm";
import { LocaleProvider } from "@/components/LocaleProvider";
import { passwordProblem, requestErrorText, linkOutcome, takeLinkToken } from "@/lib/auth/password-forms";
import { FR } from "@/lib/i18n/fr";
import { systemText } from "@/lib/i18n/system-texts";

const page = (hash: string) => {
  const replaceState = vi.fn();
  const location = { hash, pathname: "/reset-password" };
  return { replaceState, window: { location, history: { state: { key: 1 }, replaceState } } as unknown as Window };
};

describe("the token of the link", () => {
  it("is read, then removed from the address", () => {
    const { window, replaceState } = page("#token=tok123");
    expect(takeLinkToken(window)).toBe("tok123");
    expect(replaceState).toHaveBeenCalledExactlyOnceWith({ key: 1 }, "", "/reset-password");
  });

  it("is empty for an address without one, which stays as it is", () => {
    const { window, replaceState } = page("");
    expect(takeLinkToken(window)).toBe("");
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe("a new password", () => {
  it("is not sent when it was typed in two different ways", () => {
    expect(passwordProblem("new-password", "new-passwort")).toBe("The two passwords are different.");
    expect(passwordProblem("new-password", "new-password")).toBeNull();
  });

  it("leads to the screen that fits the answer", () => {
    expect(linkOutcome(null).state).toBe("done");
    expect(linkOutcome({ code: "INVALID_TOKEN", message: "Invalid token" })).toEqual({ state: "expired", error: "" });
    expect(linkOutcome({ code: "USER_NOT_FOUND" }).state).toBe("expired");
    expect(linkOutcome({ code: "TOKEN_EXPIRED" }).state).toBe("expired");
    expect(linkOutcome({ code: "PASSWORD_TOO_SHORT", message: "Password too short" })).toEqual({ state: "idle", error: "Password too short" });
    expect(linkOutcome({})).toEqual({ state: "idle", error: "Something went wrong. Check your connection and try again." });
  });

  it.each([
    ["expired", "Ce lien a expiré ou a déjà servi.", "/forgot-password"],
    ["done", "Votre mot de passe est changé.", "/login"],
  ] as const)("shows the %s screen with its way on", (state, text, href) => {
    const html = renderToStaticMarkup(<LocaleProvider messages={FR}><ResetResult state={state} /></LocaleProvider>);
    expect(html).toContain(text);
    expect(html).toContain(`href="${href}"`);
    expect(html.includes("Nirlo ne contrôle plus les agents")).toBe(state === "done");
  });
});

describe("a link that could not be asked for", () => {
  it("gives a text the user can read, in French too", () => {
    const invalid = requestErrorText({ code: "VALIDATION_ERROR", message: "[body.email] Invalid email address" });
    expect(invalid).toBe("Invalid email");
    expect(systemText(FR, invalid)).toBe("Adresse e-mail non valable");
    expect(requestErrorText({ message: "Too many requests. Please try again later." })).toMatch(/^Too many requests/);
    expect(requestErrorText({})).toBe("Something went wrong. Check your connection and try again.");
  });
});
