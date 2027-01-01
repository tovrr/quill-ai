import Link from "next/link";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { WebsiteOnly } from "@/components/AndroidApp";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { Copyright } from "@/components/site/Copyright";
import { FooterLinks } from "@/components/site/FooterLinks";
import { InEnglish } from "@/components/site/InEnglish";
import { MobileFooter } from "@/components/site/MobileFooter";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { CHANGELOG, type ChangelogEntry } from "@/lib/changelog";
import { siteTranslator } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

function formatDay(date: string, locale: Locale): string {
  const day = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));
  // French writes the first day of a month as "1er".
  return locale === "fr" ? day.replace(/^1 /, "1er ") : day;
}

function Entry({ entry, locale }: { entry: ChangelogEntry; locale: Locale }) {
  const t = siteTranslator(locale);
  const { title, text, link } = entry;
  return (
    <li>
      <h3 className="text-lg font-semibold">{t(title)}</h3>
      <p className="mt-1.5 leading-relaxed text-quill-muted">{t(text)}</p>
      {link && (
        <Link
          href={"page" in link ? sitePath(locale, link.page) : `/docs/${link.guide}`}
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4 hover:text-quill-muted"
        >
          <span>{t(link.label)}{"guide" in link && <InEnglish locale={locale} />}</span>
        </Link>
      )}
    </li>
  );
}

/** What customers can now do with Nirlo, day by day, newest first. */
export function ChangelogView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="flex min-h-screen flex-col bg-quill-bg text-quill-text">
      <SiteLanguage locale={locale} />
      <nav className="shrink-0 border-b border-quill-border">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href={sitePath(locale, "/")} className="flex items-center">
            <NirloWordmark height={26} />
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href={sitePath(locale, "/")}
              className="hidden h-9 items-center rounded-xl px-3 text-sm text-quill-muted transition-all hover:bg-quill-border hover:text-quill-text sm:flex"
            >
              <ArrowLeftIcon className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t("Home")}
            </Link>
            <Link
              href="/login?tab=signup"
              className="flex h-9 items-center rounded-xl bg-quill-accent px-4 text-sm font-medium text-white transition-all hover:bg-quill-accent-2 active:scale-95"
            >
              {t("Try Free")}
            </Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-20">
        <h1 className="text-balance font-[family-name:var(--font-sora)] text-[2rem] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-5xl">
          {t("What’s new in Nirlo")}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-quill-muted sm:text-lg">{t("What you can now do with Nirlo, newest first.")}</p>

        <div className="mt-10 sm:mt-14">
          {CHANGELOG.map(({ date, entries }) => (
            <section key={date} aria-labelledby={`day-${date}`} className="grid gap-5 border-t border-quill-border py-8 md:grid-cols-[180px_1fr] md:gap-8 md:py-10">
              <h2 id={`day-${date}`} className="text-sm text-quill-muted md:pt-1">
                <time dateTime={date}>{formatDay(date, locale)}</time>
              </h2>
              <ul className="space-y-8">
                {entries.map((entry) => {
                  const item = <Entry key={entry.title} entry={entry} locale={locale} />;
                  return entry.websiteOnly ? <WebsiteOnly key={entry.title}>{item}</WebsiteOnly> : item;
                })}
              </ul>
            </section>
          ))}
        </div>
      </main>

      <footer className="shrink-0 border-t border-quill-border px-4 pb-5 pt-7 sm:px-6 xl:py-6">
        <MobileFooter locale={locale} page="/changelog" />
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 max-xl:hidden">
          <p className="text-xs text-quill-muted"><Copyright />. {t("Secure control center for AI agents.")}</p>
          <FooterLinks locale={locale} page="/changelog" />
        </div>
      </footer>
    </div>
  );
}
