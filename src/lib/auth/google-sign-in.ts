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
