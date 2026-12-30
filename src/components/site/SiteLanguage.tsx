"use client";

import { useEffect } from "react";
import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { saveLocale } from "@/lib/i18n/save-locale";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

/** Sets the language of <html>, which the root layout takes from the app's own setting. */
export function SiteLanguage({ locale }: { locale: Locale }) {
  useEffect(() => {
    const html = document.documentElement;
    const before = html.lang;
    html.lang = locale;
    return () => {
      html.lang = before;
    };
  }, [locale]);
  return null;
}

/**
 * The same page in the other language, which becomes the language of the app too. A plain link: the
 * root layout, which gives the app its texts, is only read again when the page loads.
 */
export function LanguageLink({
  locale,
  page,
  className = "hover:text-quill-text transition-colors",
  icon = false,
}: {
  locale: Locale;
  page: SitePage;
  className?: string;
  icon?: boolean;
}) {
  const other = locale === "fr" ? "en" : "fr";
  return (
    <a
      href={sitePath(other, page)}
      hrefLang={other}
      lang={other}
      onClick={() => saveLocale(other)}
      className={className}
    >
      {icon && <GlobeAltIcon className="h-4 w-4 text-quill-muted" aria-hidden="true" />}
      {other === "fr" ? "Français" : "English"}
    </a>
  );
}
