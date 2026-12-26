import type { ReactNode } from "react";
import { ClockIcon } from "@heroicons/react/24/outline";
import { appTranslator, ExampleBadge } from "@/components/home/ActivityPreview";
import { siteTranslator } from "@/lib/i18n/site";
import type { Locale } from "@/lib/i18n/translate";

const CARD = "rounded-2xl border border-quill-border bg-quill-surface p-5";

function Meter({ label, value, percent, note }: { label: string; value: string; percent: number; note: string }) {
  return (
    <div className={CARD}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-quill-muted">{value}</span>
      </div>
      <div className="mt-3 h-1.5 rounded-full bg-quill-border">
        <div className="h-full rounded-full bg-quill-text" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-3 text-xs text-quill-muted">{note}</p>
    </div>
  );
}

function Point({ screen, title, text, locale }: { screen: ReactNode; title: string; text: string; locale: Locale }) {
  return (
    <li className="flex flex-col gap-5">
      <div className="flex flex-1 flex-col justify-center gap-3">
        <div className="flex justify-end">
          <ExampleBadge locale={locale} />
        </div>
        {screen}
      </div>
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-quill-muted">{text}</p>
      </div>
    </li>
  );
}

/** What the user controls: the Approvals and Plan usage screens, with example values and the app's own words. */
export function ControlPreview({ locale = "en" }: { locale?: Locale }) {
  const t = siteTranslator(locale);
  const app = appTranslator(locale);
  return (
    <section aria-labelledby="control-title" className="border-t border-quill-border px-4 py-16 sm:px-6 sm:py-24">
      <div className="mx-auto max-w-4xl">
        <h2
          id="control-title"
          className="mx-auto max-w-2xl text-center text-balance font-[family-name:var(--font-sora)] text-2xl font-semibold tracking-[-0.03em] sm:text-4xl"
        >
          {t("Approve first. Keep usage in check.")}
        </h2>
        <ul className="mx-auto mt-10 grid max-w-md gap-12 sm:mt-14 md:max-w-none md:grid-cols-2 md:gap-8">
          <Point
            locale={locale}
            title={t("You approve first.")}
            text={t("New Autopilot workflows start as a dry run, until you turn them on.")}
            screen={
              <div className={CARD}>
                <p className="flex items-center gap-2 text-xs text-quill-muted">
                  <ClockIcon className="h-4 w-4" aria-hidden="true" />
                  {app("Autopilot")}
                </p>
                <p className="mt-3 font-semibold">{t("Weekly client update")}</p>
                <p className="mt-1 text-sm">{t("Draft a short weekly update for our clients: progress, next steps, open questions.")}</p>
                <p className="mt-3 text-xs text-quill-muted">{app("Dry run only. Once turned on, its next run executes for real.")}</p>
                <div className="mt-4 grid grid-cols-2 gap-3 text-center text-sm font-medium">
                  <span className="rounded-xl border border-quill-border py-2.5">{app("Review")}</span>
                  <span className="rounded-xl border border-quill-text bg-quill-text py-2.5 text-quill-bg">{app("Turn on")}</span>
                </div>
              </div>
            }
          />
          <Point
            locale={locale}
            title={t("Your Nirlo usage has a limit.")}
            text={t("Each plan has a monthly cap, and you can follow it in Settings.")}
            screen={
              <>
                <Meter
                  label={app("Plan usage")}
                  value={app("{percent}% used", { percent: 38 })}
                  percent={38}
                  note={app("Resets on the 1st of each month (UTC).")}
                />
                <Meter
                  label={`${app("Messages")} · ${app("Today")}`}
                  value={app("{used} of {limit}", { used: 14, limit: 120 })}
                  percent={12}
                  note={app("All modes together.")}
                />
              </>
            }
          />
        </ul>
      </div>
    </section>
  );
}
