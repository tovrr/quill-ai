import { SITE_FR } from "@/lib/i18n/site-fr";
import { translate, type Locale } from "@/lib/i18n/translate";

/** An English text of the public pages that has a translation: a text missing from site-fr.ts does not compile. */
export type SiteMessage = keyof typeof SITE_FR;
export type SiteTranslate = (message: SiteMessage, values?: Readonly<Record<string, string | number>>) => string;

export function siteTranslator(locale: Locale): SiteTranslate {
  return (message, values) => translate(locale === "fr" ? SITE_FR : null, message, values);
}
