import { LOCALE_COOKIE, type Locale } from "@/lib/i18n/translate";

export const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

/** Keeps the language of the app in this browser. The page must be asked again to the server to change. */
export function saveLocale(locale: Locale) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${ONE_YEAR_IN_SECONDS}; samesite=lax${secure}`;
}
