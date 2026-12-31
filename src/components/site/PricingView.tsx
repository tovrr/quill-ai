import Link from "next/link";
import { ArrowLeftIcon, CheckIcon } from "@heroicons/react/24/outline";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { CheckoutButton } from "@/components/pricing/CheckoutButton";
import { TrialLink } from "@/components/pricing/TrialLink";
import { PLANS, PRO_SALES_OPEN } from "@/lib/stripe/types";
import { Copyright } from "@/components/site/Copyright";
import { FooterLinks } from "@/components/site/FooterLinks";
import { MobileFooter } from "@/components/site/MobileFooter";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { siteTranslator, type SiteMessage } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import { priceText, type Locale } from "@/lib/i18n/translate";

function Check({ color }: { color: string }) {
  return <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color }} />;
}

const QUESTIONS: { q: SiteMessage; a: SiteMessage }[] = [
  {
    q: "Can I cancel anytime?",
    a: "Yes. Cancel from Settings → Plan and usage at any time. Your plan stays active until the end of the current billing period — no partial refunds.",
  },
  {
    q: "What does the free trial include?",
    a: "Every new account gets 7 days of Pro once its email address is confirmed: approving or stopping Claude Code, Think and Pro modes, Auto mode and higher limits. No card required. The monthly usage limit is lower during the trial than on Pro.",
  },
  {
    q: "What happens when I hit my message limit?",
    a: PRO_SALES_OPEN
      ? "Limits are daily: you can send messages again the next day, or upgrade to Pro for higher limits right away."
      : "Limits are daily: you can send messages again the next day. Pro has higher limits, but it is not on sale yet.",
  },
  {
    q: "Is there a monthly limit too?",
    a: "Yes. On top of the daily limits, each plan has a fair-use monthly usage limit. You can see your usage this month in Settings. It resets on the 1st of each month (UTC).",
  },
  {
    q: "Is there an annual discount?",
    a: "Not yet. Plans are billed monthly.",
  },
  {
    q: "Does Nirlo block every risky command?",
    a: "No. Nirlo recognises the usual ones, such as git push, rm or vercel, not all of them. If Nirlo does not answer, Claude Code goes on with its own permissions. With strict mode, an option of the plugin, the risky commands Nirlo recognises are refused instead.",
  },
];

export function PricingView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale={locale} />
      {/* Nav */}
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
        <Link href={sitePath(locale, "/")} className="flex items-center gap-2.5">
          <NirloWordmark height={24} />
        </Link>
        <div className="flex items-center gap-3">
          <Link
            href={sitePath(locale, "/")}
            className="hidden sm:inline-flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
          >
            <ArrowLeftIcon className="mr-1.5 h-3.5 w-3.5" />
            {t("Home")}
          </Link>
          <Link
            href="/login?tab=signup"
            className="flex items-center h-9 px-4 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all shadow-lg shadow-[var(--color-quill-glow-22)] active:scale-95"
          >
            {t("Try Free")}
          </Link>
        </div>
      </nav>

      {/* Header */}
      <div
        className="px-4 sm:px-6 pt-14 sm:pt-20 pb-12 text-center"
        style={{ background: "radial-gradient(ellipse at 50% 0%, rgba(239,68,68,0.07) 0%, transparent 65%)" }}
      >
        <h1 className="text-3xl sm:text-5xl font-[family-name:var(--font-sora)] font-semibold tracking-[-0.03em] mb-4">{t("Simple pricing")}</h1>
        <p className="text-quill-muted text-base sm:text-lg max-w-lg mx-auto">
          {t("Seeing what Claude Code does is free. With Pro, approve its risky commands or stop it.")}
        </p>
        <p className="mt-3 text-xs text-quill-accent font-medium">
          {t("No hidden fees. Every new account gets a 7-day Pro trial once its email address is confirmed.")}
        </p>
      </div>

      {/* Plans */}
      <div className="px-4 sm:px-6 pb-16 sm:pb-24 max-w-5xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 items-start">
          {/* Free */}
          <div className="flex flex-col p-6 rounded-2xl border border-quill-border bg-quill-surface-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-muted mb-3">Free</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">{t("€{price}", { price: priceText(PLANS.FREE.price, locale) })}</span>
              <span className="text-sm text-quill-muted mb-1">{t("/mo")}</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">{t("No credit card required")}</p>
            <Link
              href="/login?tab=signup"
              className="flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-muted hover:border-quill-border-2 hover:text-quill-text transition-all mb-6"
            >
              {t("Get started")}
            </Link>
            <ul className="space-y-3">
              {PLANS.FREE.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-muted">
                  <Check color="var(--color-quill-border-2)" />
                  {t(f)}
                </li>
              ))}
            </ul>
          </div>

          {/* Pro */}
          <div className="flex flex-col p-6 rounded-2xl border-2 border-quill-accent bg-quill-surface-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-accent mb-3">{PLANS.PRO.name}</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">{t("€{price}", { price: priceText(PLANS.PRO.price, locale) })}</span>
              <span className="text-sm text-quill-muted mb-1">{t("/mo")}</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">{t("VAT included · Billed monthly · Cancel anytime")}</p>
            {PRO_SALES_OPEN ? (
              <CheckoutButton plan="pro" locale={locale} className="mb-6" />
            ) : (
              <div className="mb-6">
                <TrialLink>{t("Try Pro free for 7 days")}</TrialLink>
                <p className="text-xs text-quill-muted leading-relaxed">
                  {t("Pro is not on sale yet. Every new account gets 7 days of Pro once its email address is confirmed, no card required.")}
                </p>
              </div>
            )}
            <ul className="space-y-3">
              {PLANS.PRO.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-text">
                  <Check color="var(--color-quill-accent)" />
                  {t(f)}
                </li>
              ))}
            </ul>
          </div>

          {/* Team */}
          <div
            className="flex flex-col p-6 rounded-2xl border border-quill-border bg-quill-surface-2"
          >
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-muted mb-3">{PLANS.TEAM.name}</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">{t("€{price}", { price: priceText(PLANS.TEAM.price, locale) })}</span>
              <span className="text-sm text-quill-muted mb-1">{t("/mo")}</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">{t("Team features are not available yet")}</p>
            <span
              aria-disabled="true"
              className="flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-muted mb-6 cursor-not-allowed"
            >
              {t("Coming soon")}
            </span>
            <ul className="space-y-3">
              {PLANS.TEAM.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-text">
                  <Check color="var(--color-quill-muted)" />
                  {t(f)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* FAQ */}
        <div className="mt-16 sm:mt-20 max-w-2xl mx-auto">
          <h2 className="text-xl font-bold text-center mb-8">{t("Frequently asked questions")}</h2>
          <div className="space-y-5">
            {QUESTIONS.map(({ q, a }) => (
              <div key={q} className="border-b border-quill-border pb-5">
                <p className="text-sm font-semibold text-quill-text mb-2">{t(q)}</p>
                <p className="text-sm text-quill-muted leading-relaxed">{t(a)}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer links */}
        <div className="mt-14 pt-8 border-t border-quill-border">
          <MobileFooter locale={locale} page="/pricing" />
          <div className="flex items-center justify-between gap-4 max-xl:hidden">
            <div className="flex items-center gap-2">
              <NirloWordmark height={18} />
            </div>
            <p className="text-xs text-quill-muted"><Copyright /></p>
            <FooterLinks locale={locale} page="/pricing" />
          </div>
        </div>
      </div>
    </div>
  );
}
