import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageLink, SiteLanguage } from "@/components/site/SiteLanguage";
import { InEnglish } from "@/components/site/InEnglish";
import { SocialLinks } from "@/components/site/SocialLinks";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-quill-muted">{children}</div>
    </section>
  );
}

/**
 * Google Play asks for a web page where a person without the app can have their account deleted. Its
 * address is in the Play Console: keep it. What is deleted and kept is the same as on /privacy.
 */
export function DeleteAccountView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale={locale} />
      <nav className="mx-auto flex h-14 max-w-4xl items-center justify-between border-b border-quill-border px-4 sm:px-6">
        <Link href={sitePath(locale, "/")} aria-label="Nirlo">
          <NirloWordmark height={24} />
        </Link>
        <div className="text-xs text-quill-muted">
          <LanguageLink locale={locale} page="/delete-account" />
        </div>
      </nav>

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <h1 className="mb-3 font-[family-name:var(--font-sora)] text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
          {t("Delete your Nirlo account")}
        </h1>
        <p className="mb-10 text-base text-quill-muted">
          {t("Delete it yourself on this website, or ask us by email. You do not need the app.")}
        </p>

        <div className="space-y-10">
          <Part title={t("Delete it yourself")}>
            <ol className="list-decimal space-y-2 pl-5">
              <li>{t("Sign in on this website.")}</li>
              <li>{t("Open Settings, then Account.")}</li>
              <li>{t("Choose Delete account, then type DELETE to confirm.")}</li>
            </ol>
            <Link
              href="/settings#account"
              className="inline-flex h-11 items-center rounded-xl bg-quill-accent px-5 text-sm font-medium text-white transition-all hover:bg-quill-accent-2"
            >
              {t("Open my account settings")}
            </Link>
          </Part>

          <Part title={t("Ask us by email")}>
            <p>
              {t("If you cannot sign in, write to support@nirlo.app from the email address of your account and ask us to delete it. We may ask you to confirm that the account is yours. We answer within one month.")}
            </p>
            <p>
              <a href="mailto:support@nirlo.app" className="text-quill-accent hover:underline">
                support@nirlo.app
              </a>
            </p>
          </Part>

          <Part title={t("If you have a subscription")}>
            <p>
              {t("If your subscription still renews, cancel it first on the Nirlo website, in Settings, under Plan and usage. If you then delete your account before the end of the period you paid for, you lose the time that is left. Write to us if you need help.")}
            </p>
          </Part>

          <Part title={t("What is deleted")}>
            <p>
              {t("As soon as the account is deleted, your profile, chats, files, images, knowledge base, workflows, connections, agent keys and the activity of your agents are deleted from our database. This cannot be undone.")}
            </p>
          </Part>

          <Part title={t("What is kept")}>
            <p>
              {t("Usage statistics, such as the model, tokens and cost, are kept without a link to you. If the account had the free Pro trial, we keep a coded fingerprint of its email address for 12 months, only to give the trial once per address. The address cannot be read from it. Backups and technical logs expire on their own schedule. Stripe keeps payment records as the law requires.")}
            </p>
          </Part>
        </div>

        <div className="mt-16 flex flex-wrap gap-x-4 gap-y-1 border-t border-quill-border pt-8 text-xs text-quill-muted">
          <Link href="/privacy" className="hover:text-quill-text transition-colors">
            {t("Privacy")}<InEnglish locale={locale} />
          </Link>
          <Link href="/terms" className="hover:text-quill-text transition-colors">
            {t("Terms")}<InEnglish locale={locale} />
          </Link>
          <SocialLinks locale={locale} />
        </div>
      </main>
    </div>
  );
}
