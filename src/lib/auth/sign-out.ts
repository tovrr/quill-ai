"use client";

import { authClient } from "@/lib/auth/client";

/**
 * Ends the session and opens the sign-in page. A full page load, not a client navigation: nothing
 * of the account stays in memory. Returns false when the server did not end the session.
 */
export async function signOutToLogin(): Promise<boolean> {
  const result = await authClient.signOut().catch(() => null);
  if (!result || result.error) return false;
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full load on purpose: drops the account data in memory
  window.location.assign("/login");
  return true;
}
