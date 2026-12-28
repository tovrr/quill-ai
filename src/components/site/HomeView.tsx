import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { NirloBackdrop, NirloWordmark } from "@/components/ui/QuillLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { HeroInput } from "@/components/HeroInput";
import { ActivityPreview } from "@/components/home/ActivityPreview";
import { ControlPreview } from "@/components/home/ControlPreview";
import { LanguageLink, SiteLanguage } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";
import { ORGANIZATION } from "@/lib/seo/organization";

// What Nirlo sells is the control of agents, so their activity log comes first and the chat last.
// The other features are at /about.
export function HomeView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="relative flex min-h-screen flex-col overflow-x-clip bg-quill-bg text-quill-text">
      <SiteLanguage locale={locale} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION) }} />
      {/* Nav */}
      <nav className="shrink-0 border-b border-quill-border">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <NirloWordmark height={26} />
          </div>

          <div className="flex items-center gap-2">
            <WebsiteOnly>
              <Link
                href={sitePath(locale, "/pricing")}
                className="max-[359px]:hidden flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
              >
                {t("Pricing")}
              </Link>
            </WebsiteOnly>
            <Link
              href={sitePath(locale, "/about")}
              className="max-sm:hidden flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
            >
              {t("About")}
            </Link>
            <ThemeToggle className="h-9 w-9" />
            <Link
              href="/login"
              className="max-sm:hidden flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
            >
              {t("Sign in")}
            </Link>
            <Link
              href="/login?tab=signup"
              className="flex items-center h-9 px-4 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all active:scale-95"
            >
              {t("Try Free")}
            </Link>
          </div>
        </div>
      </nav>

      <main className="flex flex-1 flex-col">
        <section className="flex flex-col items-center px-4 pb-16 pt-12 text-center sm:px-6 sm:pb-24 sm:pt-20">
          <h1 className="max-w-3xl text-balance font-[family-name:var(--font-sora)] text-[2rem] font-semibold tracking-[-0.03em] leading-[1.1] sm:text-[3.5rem]">
            {t("See what your AI agents do.")}
          </h1>
          <p className="mt-4 max-w-2xl text-balance text-base leading-relaxed text-quill-muted sm:mt-6 sm:text-lg">
            {t("Connect Claude Code and see its commands, the names of the files it changes and the web pages it opens, in one log. With Pro, approve the risky commands Nirlo recognises, or stop it before its next action. Schedule recurring tasks that run for real only after you approve them.")}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3 sm:mt-8">
            <Link
              href="/docs/connect-claude-code"
              className="flex h-11 items-center rounded-xl bg-quill-accent px-5 text-sm font-medium text-white transition-all hover:bg-quill-accent-2 active:scale-95"
            >
              {t("Connect Claude Code")}
            </Link>
            <a
              href="#chat"
              className="flex h-11 items-center rounded-xl border border-quill-border-2 px-5 text-sm font-medium transition-all hover:bg-quill-border"
            >
              {t("Try the chat, no account needed")}
            </a>
          </div>
          {locale === "fr" && <p className="mt-4 text-xs text-quill-muted">Le guide pour connecter Claude Code est en anglais.</p>}
          {/* On phones the bar has no room for this link. */}
          <p className="mt-4 text-sm text-quill-muted sm:hidden">
            {t("Already have an account?")}{" "}
            <Link href="/login" className="inline-block py-2 text-quill-accent hover:text-quill-accent-2 transition-colors">
              {t("Sign in")}
            </Link>
          </p>
          <p className="mt-4 max-w-xl text-balance text-xs leading-relaxed text-quill-muted">
            {t("What Claude Code sends to Nirlo: the tools it uses, whether they worked and how long they took, a session identifier, the first line of commands, the lines of risky commands and their folder, file paths and web addresses.")}
          </p>
          <div className="mt-10 w-full max-w-4xl sm:mt-14">
            <ActivityPreview locale={locale} />
          </div>
        </section>

        <ControlPreview locale={locale} />

        <section
          id="chat"
          aria-labelledby="chat-title"
          className="relative flex flex-col items-center overflow-hidden border-t border-quill-border px-4 pb-28 pt-16 sm:px-6 sm:pb-52 sm:pt-24"
        >
          <div className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-4 sm:px-6" aria-hidden="true">
            <NirloBackdrop />
          </div>
          <h2
            id="chat-title"
            className="relative text-center text-balance font-[family-name:var(--font-sora)] text-2xl font-semibold tracking-[-0.03em] sm:text-4xl"
          >
            {t("Or start with a chat.")}
          </h2>
          <p className="relative mt-3 max-w-xl text-center text-sm leading-relaxed text-quill-muted sm:text-base">
            {t("Write, build a page or think a question through. Nirlo picks the model.")}
          </p>
          <div className="relative mt-6 flex w-full max-w-2xl flex-col items-center gap-3 sm:mt-8">
            <HeroInput locale={locale} />
            <p className="text-center text-xs text-quill-muted">
              {t("Already have an account?")}{" "}
              <Link href="/login" className="text-quill-accent hover:text-quill-accent-2 transition-colors">
                {t("Sign in")}
              </Link>
              {" · "}
              <Link href={sitePath(locale, "/about")} className="text-quill-accent hover:text-quill-accent-2 transition-colors">
                {t("Learn more")}
              </Link>
            </p>
          </div>
        </section>
      </main>

      {/* Minimal footer */}
      <footer className="shrink-0 border-t border-quill-border px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 sm:flex-row">
          <p className="text-xs text-quill-muted">© 2026 Nirlo. {t("Secure control center for AI agents.")}</p>
          <div className="flex flex-wrap justify-center gap-x-5 text-xs text-quill-muted">
            <Link href={sitePath(locale, "/about")} className="hover:text-quill-text transition-colors">
              {t("About")}
            </Link>
            <WebsiteOnly>
              <Link href={sitePath(locale, "/pricing")} className="hover:text-quill-text transition-colors">
                {t("Pricing")}
              </Link>
            </WebsiteOnly>
            <Link href="/docs" className="hover:text-quill-text transition-colors">
              {t("Docs")}
            </Link>
            <Link href="/privacy" className="hover:text-quill-text transition-colors">
              {t("Privacy")}
            </Link>
            <Link href="/terms" className="hover:text-quill-text transition-colors">
              {t("Terms")}
            </Link>
            <SocialLinks locale={locale} />
            <LanguageLink locale={locale} page="/" />
          </div>
        </div>
      </footer>
    </div>
  );
}
