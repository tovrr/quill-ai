import { siteTranslator } from "@/lib/i18n/site";
import type { Locale } from "@/lib/i18n/translate";

/** Says, after a link of a French page, that the page behind it is in English. */
export function InEnglish({ locale, short = false }: { locale: Locale; short?: boolean }) {
  if (locale === "en") return null;
  const text = siteTranslator(locale)("(in English)");
  if (!short) return <> {text}</>;
  return (
    <>
      <span aria-hidden="true" className="ml-1 text-[11px] text-quill-muted">EN</span>
      <span className="sr-only"> {text}</span>
    </>
  );
}
