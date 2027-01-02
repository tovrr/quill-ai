"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { useLocale, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { sitePath } from "@/lib/i18n/site-path";
import { Copyright } from "@/components/site/Copyright";
import { TemplateGallery, TradeThemes } from "@/components/templates";
import { findTheme } from "@/lib/themes/catalog";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { MobileTabBar } from "@/components/layout/MobileTabBar";

function TemplatesContent() {
  const t = useT();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const theme = findTheme(searchParams.get("theme"));
  const category = (searchParams.get("category") as any) || undefined;

  return (
    <div className="flex h-dvh flex-col bg-quill-bg md:block md:h-auto md:min-h-screen">
      {/* On phones the page scrolls inside this element, never as a whole: the Android app stretches a whole page, bottom bar included. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-none md:overflow-visible">
        {/* Header */}
        <header className="sticky top-0 z-40 border-b border-quill-border bg-quill-bg/95 backdrop-blur supports-backdrop-filter:bg-quill-bg/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href={sitePath(locale, "/")} className="flex items-center gap-2 text-quill-muted hover:text-quill-text transition-colors">
                <ArrowLeftIcon className="h-5 w-5" />
                <span className="text-sm font-medium hidden sm:inline">{t("Back to Home")}</span>
              </Link>
              <div className="h-6 w-px bg-quill-border hidden sm:block" />
              <div>
                <h1 className="text-lg font-semibold">{t("Template Marketplace")}</h1>
                <p className="text-xs text-quill-muted hidden sm:block">{t("Choose from pre-built templates")}</p>
              </div>
            </div>
            <AccountMenu compact="below-lg" />
          </div>
        </header>

        {/* Main Content */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
          <TradeThemes theme={theme} />
          {!theme && <TemplateGallery selectedCategory={category} />}
        </main>

        {/* Footer */}
        <footer className="border-t border-quill-border px-4 sm:px-6 py-6 mt-12">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-xs text-quill-muted text-center"><Copyright />. {t("Template Marketplace.")}</p>
            <div className="flex gap-4 text-xs text-quill-muted">
              <Link href="/docs" className="hover:text-quill-text transition-colors">
                {t("Documentation")}
              </Link>
              <WebsiteOnly>
                <Link href={sitePath(locale, "/pricing")} className="hover:text-quill-text transition-colors">
                  {t("Pricing")}
                </Link>
              </WebsiteOnly>
            </div>
          </div>
        </footer>
      </div>
      <MobileTabBar />
    </div>
  );
}

/** The page of the templates and the themes, at /templates and /fr/templates. */
export function TemplatesView() {
  const t = useT();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-quill-bg flex items-center justify-center">
          <div className="text-quill-muted">{t("Loading templates...")}</div>
        </div>
      }
    >
      <TemplatesContent />
    </Suspense>
  );
}
