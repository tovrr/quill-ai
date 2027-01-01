import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { InEnglish } from "@/components/site/InEnglish";
import { LanguageLink } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

const LINK = "hover:text-quill-text transition-colors";

/**
 * The links at the bottom of the home, about, pricing, download, changelog and security pages, in a single row on a wide screen.
 * Under `xl`, `MobileFooter` takes over. A page does not link to itself.
 */
export function FooterLinks({ locale, page }: { locale: Locale; page: SitePage }) {
  const t = siteTranslator(locale);
  return (
    <div className="flex flex-wrap justify-center gap-x-5 text-xs text-quill-muted max-xl:hidden">
      {page !== "/about" && <Link href={sitePath(locale, "/about")} className={LINK}>{t("About")}</Link>}
      {page !== "/pricing" && (
        <WebsiteOnly>
          <Link href={sitePath(locale, "/pricing")} className={LINK}>{t("Pricing")}</Link>
        </WebsiteOnly>
      )}
      {page !== "/download" && (
        <WebsiteOnly>
          <Link href={sitePath(locale, "/download")} className={LINK}>{t("Install")}</Link>
        </WebsiteOnly>
      )}
      {page !== "/changelog" && <Link href={sitePath(locale, "/changelog")} className={LINK}>{t("What’s new")}</Link>}
      <Link href="/docs" className={LINK}>{t("Docs")}<InEnglish locale={locale} /></Link>
      <Link href="/privacy" className={LINK}>{t("Privacy")}<InEnglish locale={locale} /></Link>
      <Link href="/terms" className={LINK}>{t("Terms")}<InEnglish locale={locale} /></Link>
      {page !== "/security" && <Link href={sitePath(locale, "/security")} className={LINK}>{t("Security")}</Link>}
      <SocialLinks locale={locale} />
      <LanguageLink locale={locale} page={page} />
    </div>
  );
}
