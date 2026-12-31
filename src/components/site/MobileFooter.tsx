import Link from "next/link";
import type { ReactNode } from "react";
import { WebsiteOnly } from "@/components/AndroidApp";
import { Copyright } from "@/components/site/Copyright";
import { InEnglish } from "@/components/site/InEnglish";
import { LanguageLink } from "@/components/site/SiteLanguage";
import { NirloSignature } from "@/components/ui/QuillLogo";
import { LinkedInLogo, XLogo } from "@/components/ui/SocialLogos";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";
import { LINKEDIN_URL, X_URL } from "@/lib/seo/organization";

const LINK = "inline-flex min-h-11 min-w-11 items-center whitespace-nowrap text-[13px] text-quill-text";
const BUTTON =
  "flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-quill-border-2 bg-quill-surface text-[13px] text-quill-text";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <nav aria-label={title} className="flex items-start gap-3">
      <span aria-hidden="true" className="flex min-h-11 w-[46px] shrink-0 items-center text-xs text-quill-muted">{title}</span>
      <div className="flex flex-wrap gap-x-3">{children}</div>
    </nav>
  );
}

/**
 * The bottom of the public pages on a phone or a tablet, under `xl`; `FooterLinks` is the row of a wide screen.
 * Only the home page ends on a call to action: the others already have one just above.
 * A page does not link to itself.
 */
export function MobileFooter({ locale, page }: { locale: Locale; page: SitePage }) {
  const t = siteTranslator(locale);
  return (
    <div className="mx-auto w-full max-w-md xl:hidden">
      {page === "/" && (
        <>
          <p className="text-balance font-[family-name:var(--font-sora)] text-[26px] font-semibold leading-[1.15] tracking-[-0.03em]">
            {t("Keep an eye on your agents.")}
          </p>
          <Link
            href="/login?tab=signup"
            className="mb-3.5 mt-[18px] flex h-12 items-center justify-center rounded-xl bg-quill-accent text-[15px] font-medium text-white transition-all hover:bg-quill-accent-2 active:scale-95"
          >
            {t("Start Free")}
          </Link>
        </>
      )}
      <Group title={t("Product")}>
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
        <Link href="/docs" className={LINK}>Docs<InEnglish locale={locale} short /></Link>
      </Group>
      <Group title={t("Legal")}>
        <Link href="/privacy" className={LINK}>{t("Privacy")}<InEnglish locale={locale} short /></Link>
        <Link href="/terms" className={LINK}>{t("Terms")}<InEnglish locale={locale} short /></Link>
        {page !== "/security" && <Link href={sitePath(locale, "/security")} className={LINK}>{t("Security")}</Link>}
      </Group>
      <div className="mb-[18px] mt-2 flex items-center justify-between">
        <div className="flex gap-2">
          <a href={LINKEDIN_URL} aria-label={t("Nirlo on LinkedIn")} className={BUTTON}><LinkedInLogo /></a>
          <a href={X_URL} aria-label={t("Nirlo on X")} className={BUTTON}><XLogo /></a>
        </div>
        <LanguageLink locale={locale} page={page} className={`${BUTTON} px-3.5`} icon />
      </div>
      <NirloSignature />
      <p className="mt-3.5 text-xs text-quill-muted"><Copyright />. {t("Secure control center for AI agents.")}</p>
    </div>
  );
}
