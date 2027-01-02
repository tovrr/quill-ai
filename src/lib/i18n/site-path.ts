import type { Locale } from "@/lib/i18n/translate";

/**
 * The public pages exist at two addresses, one per language: the address decides, never the cookie
 * of the app. A visitor and a search engine always get the language of the link they followed.
 */
export type SitePage = "/" | "/about" | "/pricing" | "/delete-account" | "/security" | "/download" | "/changelog" | "/templates";

export function sitePath(locale: Locale, page: SitePage): string {
  if (locale === "en") return page;
  return page === "/" ? "/fr" : `/fr${page}`;
}
