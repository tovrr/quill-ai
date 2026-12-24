import Image from "next/image";
import { siteTranslator } from "@/lib/i18n/site";
import type { Locale } from "@/lib/i18n/translate";

/**
 * Real screens of the app, taken with a made-up account at a phone's width (public/home).
 * Each one has a light and a dark version, shown with the visitor's theme.
 */
const SCREENS = [
  {
    file: "approvals",
    height: 530,
    alt: "Approvals: an Autopilot workflow in dry run, with the buttons Review and Turn on",
    title: "Nothing runs unseen.",
    text: "New Autopilot workflows start as a dry run. You approve them before they go live.",
  },
  {
    file: "activity",
    height: 594,
    alt: "Agent activity: three tool calls with their time and status, and a Download CSV button",
    title: "Every tool call is logged.",
    text: "See what ran, when, and whether it worked. Download it as CSV.",
  },
  {
    file: "usage",
    height: 566,
    alt: "Plan usage: the share of the monthly limit used, and today's messages",
    title: "Usage has a limit.",
    text: "Each plan has a monthly cap, and you can follow it in Settings.",
  },
] as const;

export function ControlPreview({ locale = "en" }: { locale?: Locale }) {
  const t = siteTranslator(locale);
  return (
    <section aria-labelledby="control-title" className="border-t border-quill-border px-4 py-16 sm:px-6 sm:py-24">
      <div className="mx-auto max-w-6xl">
        <h2
          id="control-title"
          className="mx-auto max-w-2xl text-center text-balance font-[family-name:var(--font-sora)] text-2xl font-semibold tracking-[-0.03em] sm:text-4xl"
        >
          {t("See what your agents do. Decide what they can do.")}
        </h2>
        <ul className="mx-auto mt-10 grid max-w-md gap-12 sm:mt-14 lg:max-w-none lg:grid-cols-3 lg:gap-8">
          {SCREENS.map((screen) => (
            <li key={screen.file} className="flex flex-col gap-5">
              <div className="flex items-center lg:h-80">
                {(["light", "dark"] as const).map((theme) => (
                  <Image
                    key={theme}
                    src={`/home/${screen.file}-${theme}.webp`}
                    alt={t(screen.alt)}
                    width={716}
                    height={screen.height}
                    unoptimized
                    className={`h-auto w-full ${theme === "light" ? "dark:hidden" : "hidden dark:block"}`}
                  />
                ))}
              </div>
              <div>
                <h3 className="text-base font-semibold">{t(screen.title)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-quill-muted">{t(screen.text)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
