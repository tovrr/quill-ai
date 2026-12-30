import Link from "next/link";
import type { ComponentType, SVGProps } from "react";
import { ArrowLeftIcon, CommandLineIcon, ComputerDesktopIcon, DevicePhoneMobileIcon } from "@heroicons/react/24/outline";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { Copyright } from "@/components/site/Copyright";
import { FooterLinks } from "@/components/site/FooterLinks";
import { MobileFooter } from "@/components/site/MobileFooter";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { DOWNLOADS, type DownloadLinks } from "@/lib/downloads";
import { siteTranslator, type SiteMessage } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

const VERSIONS: {
  id: keyof DownloadLinks;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  title: SiteMessage;
  /** Shown once the version can be installed. */
  text: SiteMessage;
  /** Shown until then. */
  soon: SiteMessage;
  action: SiteMessage;
}[] = [
  {
    id: "android",
    icon: DevicePhoneMobileIcon,
    title: "Android",
    text: "Your chats and your approvals, in an app on your phone.",
    soon: "You will have your chats and your approvals in an app on your phone.",
    action: "Open in Google Play",
  },
  {
    id: "computer",
    icon: ComputerDesktopIcon,
    title: "Computer",
    text: "Nirlo in its own window, with a keyboard shortcut to show or hide it.",
    soon: "You will have Nirlo in its own window, with a keyboard shortcut to show or hide it.",
    action: "Download for your computer",
  },
  {
    id: "terminal",
    icon: CommandLineIcon,
    title: "Command line",
    text: "See what your agents do, and stop them, from your terminal.",
    soon: "You will see what your agents do, and stop them, from your terminal.",
    action: "Read the install guide",
  },
];

/** Every way to install Nirlo: from the browser today, then the apps. A version that is not ready says so, and offers nothing to click. */
export function DownloadView({ locale, links = DOWNLOADS }: { locale: Locale; links?: DownloadLinks }) {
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

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-20">
        <h1 className="text-center text-balance font-[family-name:var(--font-sora)] text-[2rem] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-5xl">
          {t("Install Nirlo")}
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-center text-balance text-base leading-relaxed text-quill-muted sm:text-lg">
          {t("From your browser today. The apps are coming.")}
        </p>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 rounded-2xl border border-quill-border bg-quill-surface p-5 sm:flex-row sm:items-center sm:mt-14 sm:p-6">
          <div>
            <h2 className="font-semibold">{t("From your browser, now")}</h2>
            <p className="mt-1 text-sm leading-relaxed text-quill-muted">{t("On nirlo.app, open the menu of Chrome or Edge and choose the option that installs the app, or adds it to your home screen. Nirlo then opens in its own window.")}</p>
          </div>
          <Link
            href="/agent"
            className="flex h-11 shrink-0 items-center rounded-xl bg-quill-accent px-5 text-sm font-medium text-white transition-all hover:bg-quill-accent-2 active:scale-95"
          >
            {t("Open Nirlo")}
          </Link>
        </div>

        <ul className="mt-4 grid gap-4 md:grid-cols-3">
          {VERSIONS.map(({ id, icon: Icon, title, text, soon, action }) => {
            const href = links[id];
            return (
              <li key={id} className="flex flex-col rounded-2xl border border-quill-border bg-quill-surface p-5 sm:p-6">
                <Icon className="h-7 w-7" aria-hidden="true" />
                <h2 className="mt-4 text-lg font-semibold">{t(title)}</h2>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-quill-muted">{t(href ? text : soon)}</p>
                {href ? (
                  <a
                    href={href}
                    className="mt-5 flex h-11 items-center justify-center rounded-xl bg-quill-accent px-4 text-sm font-medium text-white transition-all hover:bg-quill-accent-2 active:scale-95"
                  >
                    {t(action)}
                  </a>
                ) : (
                  <p className="mt-5 flex h-11 items-center justify-center rounded-xl border border-dashed border-quill-border-2 text-sm text-quill-muted">
                    {t("Coming soon")}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </main>

      <footer className="shrink-0 border-t border-quill-border px-4 pb-5 pt-7 sm:px-6 xl:py-6">
        <MobileFooter locale={locale} page="/download" />
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 max-xl:hidden">
          <p className="text-xs text-quill-muted"><Copyright />. {t("Secure control center for AI agents.")}</p>
          <FooterLinks locale={locale} page="/download" />
        </div>
      </footer>
    </div>
  );
}
