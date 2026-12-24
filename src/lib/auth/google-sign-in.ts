import { authClient } from "@/lib/auth/client";

/**
 * Sends the browser to Google's sign-in page. Better Auth returns a refusal of our own server
 * (unknown origin, provider not configured, rate limit) instead of throwing it: it is thrown here,
 * so that the caller never waits for a page that will not come.
 */
export async function redirectToGoogle(returnPath: string): Promise<void> {
  const { data, error } = await authClient.signIn.social({
    provider: "google",
    callbackURL: `${window.location.origin}${returnPath}`,
  });
  if (error) throw new Error(error.message || `Sign-in refused (${error.status})`);
  if (!data?.url) throw new Error("No sign-in page returned");
}

/**
 * One press of the button. `start` resolves to "leaving" when the browser is about to show Google's
 * page: the button spins until then. "elsewhere" means the sign-in goes on in another window.
 */
export async function runGoogleSignIn({
  start,
  setSpinning,
  onFailedChange,
}: {
  start: () => Promise<"leaving" | "elsewhere">;
  setSpinning: (spinning: boolean) => void;
  onFailedChange?: (failed: boolean) => void;
}): Promise<void> {
  setSpinning(true);
  onFailedChange?.(false);
  try {
    if ((await start()) === "elsewhere") setSpinning(false);
  } catch (error) {
    // Usually a deploy setting: GOOGLE_CLIENT_ID/SECRET, the redirect URI or the trusted origins.
    console.error("Google sign-in failed:", error instanceof Error ? error.message : "Unknown error");
    setSpinning(false);
    onFailedChange?.(true);
  }
}

/**
 * Back from Google's page, the browser may restore ours as it was left, still spinning. Calls
 * `reset` then, and returns the function that stops listening.
 */
export function onPageRestored(target: Pick<Window, "addEventListener" | "removeEventListener">, reset: () => void) {
  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) reset();
  };
  target.addEventListener("pageshow", handlePageShow);
  return () => target.removeEventListener("pageshow", handlePageShow);
}
