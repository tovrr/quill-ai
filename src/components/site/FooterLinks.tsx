import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { LanguageLink } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

const LINK = "hover:text-quill-text transition-colors";

/**
 * The links at the bottom of the home, about, pricing and security pages. On a phone or a tablet: two columns, then the
 * profiles and the language on a line of their own. From `xl` up: a single row.
 * A page does not link to itself.
 */
export function FooterLinks({ locale, page }: { locale: Locale; page: SitePage }) {
  const t = siteTranslator(locale);
  return (
    <div className="w-full max-w-md text-xs text-quill-muted xl:flex xl:w-auto xl:max-w-none xl:flex-wrap xl:justify-center xl:gap-x-5">
      <div className="grid grid-cols-2 gap-x-4 xl:contents">
        <div className="flex flex-col items-start gap-y-1 xl:contents">
          {page !== "/about" && <Link href={sitePath(locale, "/about")} className={LINK}>{t("About")}</Link>}
          {page !== "/pricing" && (
            <WebsiteOnly>
              <Link href={sitePath(locale, "/pricing")} className={LINK}>{t("Pricing")}</Link>
            </WebsiteOnly>
          )}
          <Link href="/docs" className={LINK}>{t("Docs")}</Link>
        </div>
        <div className="flex flex-col items-start gap-y-1 xl:contents">
          <Link href="/privacy" className={LINK}>{t("Privacy")}</Link>
          <Link href="/terms" className={LINK}>{t("Terms")}</Link>
          {page !== "/security" && <Link href={sitePath(locale, "/security")} className={LINK}>{t("Security")}</Link>}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 border-t border-quill-border pt-3 xl:contents">
        <div className="flex gap-x-5 xl:contents">
          <SocialLinks locale={locale} />
        </div>
        <div className="flex xl:contents">
          <LanguageLink locale={locale} page={page} />
        </div>
      </div>
    </div>
  );
}
