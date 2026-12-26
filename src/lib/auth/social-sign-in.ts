import { authClient } from "@/lib/auth/client";

export type SocialProvider = "google" | "github";
export const PROVIDER_NAMES = { google: "Google", github: "GitHub" } as const;

const FAILED = {
  google: "Google sign-in did not finish. Please try again.",
  github: "GitHub sign-in did not finish. Please try again.",
} as const;

/** Refusals of GitHub sign-in that need another action than trying again, by code of Better Auth. */
const GITHUB_REFUSALS: Record<string, string> = {
  account_not_linked: "An account already uses this email address. Sign in the way you did before, with your password or with Google, then link GitHub in Settings.",
  email_not_verified: "GitHub gave us no confirmed email address. Confirm your address on GitHub, then try again.",
  email_not_found: "GitHub gave us no confirmed email address. Confirm your address on GitHub, then try again.",
};

export function signInFailedText(provider: SocialProvider): string {
  return FAILED[provider];
}

/** The address of the sign-in page after a refusal of GitHub. Better Auth adds `error` itself. */
export function githubErrorPath(returnPath: string, error?: string): string {
  const query = new URLSearchParams({ provider: "github", callbackUrl: returnPath });
  if (error) query.set("error", error);
  return `/login?${query}`;
}

/** The error the sign-in page opens with. Only our own texts: anyone can write the address. */
export function loginErrorText(params: Pick<URLSearchParams, "get">): string {
  const error = params.get("error");
  // Set by NativeSignInListener when Google sign-in from the Android app did not finish.
  if (error === "google_app") return FAILED.google;
  if (!error || params.get("provider") !== "github") return "";
  return Object.hasOwn(GITHUB_REFUSALS, error) ? GITHUB_REFUSALS[error] : FAILED.github;
}

/**
 * Sends the browser to the sign-in page of Google or GitHub. Better Auth returns a refusal of our own server
 * (unknown origin, provider not configured, rate limit) instead of throwing it: it is thrown here,
 * so that the caller never waits for a page that will not come.
 */
export async function redirectToProvider(provider: SocialProvider, returnPath: string): Promise<void> {
  const { data, error } = await authClient.signIn.social({
    provider,
    callbackURL: `${window.location.origin}${returnPath}`,
    ...(provider === "github" ? { errorCallbackURL: `${window.location.origin}${githubErrorPath(returnPath)}` } : {}),
  });
  if (error) throw new Error(error.message || `Sign-in refused (${error.status})`);
  if (!data?.url) throw new Error("No sign-in page returned");
}

/**
 * One press of the button. `start` resolves to "leaving" when the browser is about to show the
 * provider's page: the button spins until then. "elsewhere" means the sign-in goes on in another window.
 */
export async function runSocialSignIn({
  provider,
  start,
  setSpinning,
  onFailedChange,
}: {
  provider: SocialProvider;
  start: () => Promise<"leaving" | "elsewhere">;
  setSpinning: (spinning: boolean) => void;
  onFailedChange?: (failed: boolean) => void;
}): Promise<void> {
  setSpinning(true);
  onFailedChange?.(false);
  try {
    if ((await start()) === "elsewhere") setSpinning(false);
  } catch (error) {
    // Usually a deploy setting: the client id and secret of the provider, the redirect URI or the trusted origins.
    console.error(`${PROVIDER_NAMES[provider]} sign-in failed:`, error instanceof Error ? error.message : "Unknown error");
    setSpinning(false);
    onFailedChange?.(true);
  }
}

/**
 * Back from the provider's page, the browser may restore ours as it was left, still spinning. Calls
 * `reset` then, and returns the function that stops listening.
 */
export function onPageRestored(target: Pick<Window, "addEventListener" | "removeEventListener">, reset: () => void) {
  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) reset();
  };
  target.addEventListener("pageshow", handlePageShow);
  return () => target.removeEventListener("pageshow", handlePageShow);
}
