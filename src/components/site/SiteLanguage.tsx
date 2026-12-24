"use client";

import Link from "next/link";
import { useEffect } from "react";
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

/** The same page in the other language. */
export function LanguageLink({ locale, page }: { locale: Locale; page: SitePage }) {
  const other = locale === "fr" ? "en" : "fr";
  return (
    <Link href={sitePath(other, page)} hrefLang={other} lang={other} className="hover:text-quill-text transition-colors">
      {other === "fr" ? "Français" : "English"}
    </Link>
  );
}
