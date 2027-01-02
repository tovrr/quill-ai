"use client";

import { authClient } from "@/lib/auth/client";
import { clearHandedOffChatList } from "@/lib/chat/chat-list-handoff";
import { forgetDeviceAlerts } from "@/lib/push/device";

/** Ends the session, and with it the alerts of this browser and the chat titles the tab may hold. Returns false when the server did not end the session. */
export async function signOut(): Promise<boolean> {
  const result = await authClient.signOut().catch(() => null);
  if (!result || result.error) return false;
  clearHandedOffChatList();
  await forgetDeviceAlerts();
  return true;
}

/**
 * Ends the session and opens the sign-in page. A full page load, not a client navigation: nothing
 * of the account stays in memory. Returns false when the server did not end the session.
 */
export async function signOutToLogin(): Promise<boolean> {
  if (!(await signOut())) return false;
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full load on purpose: drops the account data in memory
  window.location.assign("/login");
  return true;
}
