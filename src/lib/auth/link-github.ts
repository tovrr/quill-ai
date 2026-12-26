import { authClient } from "@/lib/auth/client";
import type { Message } from "@/lib/i18n/translate";

/** Where GitHub comes back to, whether the account was linked or refused. Better Auth adds `error` to the second. */
export const LINKED_PATH = "/settings#account";
export const LINK_REFUSED_PATH = "/settings?link=github#account";

export const LINK_FAILED: Message = "GitHub could not be linked. Please try again.";

/** Refusals that need another action than trying again, by code of Better Auth. */
const LINK_REFUSALS: Record<string, Message> = {
  email_does_not_match: "This GitHub account uses another email address. Choose the one whose main address is that of your Nirlo account.",
  account_already_linked_to_different_user: "This GitHub account is already linked to another Nirlo account.",
  // An address not confirmed on GitHub. A session that ended in the meantime has the same code.
  unable_to_link_account: "GitHub could not be linked. Check that your email address is confirmed on GitHub, then try again.",
};

/** The error the settings open with. Only our own texts: anyone can write the address. */
export function linkErrorText(params: Record<string, string | string[] | undefined>): Message | null {
  if (params.link !== "github" || typeof params.error !== "string") return null;
  return Object.hasOwn(LINK_REFUSALS, params.error) ? LINK_REFUSALS[params.error] : LINK_FAILED;
}

/**
 * Sends the browser to GitHub, to link one of its accounts to the Nirlo account signed in here. Better Auth
 * accepts it only if GitHub has confirmed the address and it is that of the Nirlo account.
 */
export async function redirectToLinkGithub(): Promise<void> {
  const { data, error } = await authClient.linkSocial({
    provider: "github",
    callbackURL: `${window.location.origin}${LINKED_PATH}`,
    errorCallbackURL: `${window.location.origin}${LINK_REFUSED_PATH}`,
  });
  if (error) throw new Error(error.message || `Link refused (${error.status})`);
  if (!data?.url) throw new Error("No GitHub page returned");
}

/** One press of the button. It stays busy while the browser leaves for GitHub, and says so when it could not. */
export async function runLinkGithub({
  setBusy,
  setProblem,
}: {
  setBusy: (busy: boolean) => void;
  setProblem: (problem: Message | null) => void;
}): Promise<void> {
  setBusy(true);
  setProblem(null);
  try {
    await redirectToLinkGithub();
  } catch (error) {
    console.error("Linking GitHub failed:", error instanceof Error ? error.message : "Unknown error");
    setBusy(false);
    setProblem(LINK_FAILED);
  }
}
