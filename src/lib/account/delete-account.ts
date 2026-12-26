"use client";

import { deletionProblem, type DeletionProblem } from "@/lib/account/deletion-messages";
import { authClient } from "@/lib/auth/client";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

/** Deletes the signed-in account, then opens the home page. Returns what to show when it is refused. */
export async function deleteAccount(locale: Locale = "en"): Promise<DeletionProblem | null> {
  const result = await authClient.deleteUser().catch(() => null);
  if (!result || result.error) return deletionProblem(result?.error?.code);

  // The preferences, pinned chats and custom instructions kept in this browser go too.
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // storage blocked: nothing to clear
  }
  // A full load on purpose: drops the account data in memory.
  window.location.assign(sitePath(locale, "/"));
  return null;
}
