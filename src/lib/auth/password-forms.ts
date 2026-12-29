/** What the forms of a forgotten password and of a new address decide, without React: test/password-forms.test.tsx. */

const FAILED = "Something went wrong. Check your connection and try again.";

/** An error of the auth client. A network failure has none of the two. */
export type Refusal = { code?: string; message?: string };

/** The token of a link made by `accountLink` (src/lib/email/account-email.ts). */
export function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
}

/**
 * Reads the token of the page's address and removes it from there: the page view tools can read the
 * whole address, fragment included.
 */
export function takeLinkToken({ location, history }: Pick<Window, "location" | "history">): string {
  const token = tokenFromHash(location.hash);
  if (token) history.replaceState(history.state, "", location.pathname);
  return token;
}

/** Why the form is not sent, or null. */
export function passwordProblem(password: string, repeated: string): string | null {
  return password === repeated ? null : "The two passwords are different.";
}

const BAD_LINK = ["TOKEN_EXPIRED", "INVALID_TOKEN", "USER_NOT_FOUND"];

/** The screen after a link was used, from the answer of the server: `error` is shown above the form. */
export function linkOutcome(refusal: Refusal | null): { state: "done" | "expired" | "idle"; error: string } {
  if (!refusal) return { state: "done", error: "" };
  if (refusal.code && BAD_LINK.includes(refusal.code)) return { state: "expired", error: "" };
  return { state: "idle", error: refusal.message ?? FAILED };
}

/** Confirms the address of a link: null once it is done. Throws when the server cannot be reached. */
export async function confirmAddress(token: string): Promise<Refusal | null> {
  const res = await fetch("/api/confirm-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return res.ok ? null : ((await res.json().catch(() => ({}))) as Refusal);
}

/** What follows the button that sends the confirmation again, from the answer of the server. */
export function resendOutcome(refusal: Refusal | null): { state: "sent" | "confirmed" | "idle"; error: string } {
  if (!refusal) return { state: "sent", error: "" };
  // Confirmed in another tab.
  if (refusal.code === "EMAIL_ALREADY_VERIFIED") return { state: "confirmed", error: "" };
  return { state: "idle", error: refusal.message ?? FAILED };
}

/** The text shown when a link could not be asked for. */
export function requestErrorText(refusal: Refusal): string {
  // The browser accepts some addresses that the server refuses ("a@b").
  return refusal.code === "VALIDATION_ERROR" ? "Invalid email" : (refusal.message ?? FAILED);
}
