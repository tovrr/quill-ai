import { hasGuestConversation, startGuestConversation } from "@/lib/chat/guest-session";
import type { Locale } from "@/lib/i18n/translate";
import type { Theme, ThemeValues } from "@/lib/themes/catalog";
import { themeConversation } from "@/lib/themes/render";

/** The address to go to, or why the theme is not open. "replace": ask first, then call openThemeAsGuest. */
export type ThemeOpening = { address: string } | "replace" | "limit" | "busy" | "failed";

/** Without an account, the site goes in the browser, in place of the conversation kept there. */
export function openThemeAsGuest(theme: Theme, values: ThemeValues, locale: Locale): ThemeOpening {
  try {
    const { request, answer } = themeConversation(theme, values, locale);
    startGuestConversation(request, answer);
    return { address: "/agent" };
  } catch {
    return "failed";
  }
}

export async function openTheme(theme: Theme, values: ThemeValues, locale: Locale): Promise<ThemeOpening> {
  const response = await fetch("/api/themes/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme: theme.id, values, locale }),
  }).catch(() => null);
  if (response?.status === 401) return hasGuestConversation() ? "replace" : openThemeAsGuest(theme, values, locale);
  // A short wait: the counter did not answer, or the day of the limit is about to end.
  if (response?.status === 429) return Number(response.headers.get("Retry-After") ?? Infinity) <= 60 ? "busy" : "limit";
  const body = response?.ok ? ((await response.json().catch(() => null)) as { chatId?: string } | null) : null;
  return body?.chatId ? { address: `/agent?chat=${encodeURIComponent(body.chatId)}` } : "failed";
}
