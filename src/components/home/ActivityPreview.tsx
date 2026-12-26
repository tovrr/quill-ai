import { FR } from "@/lib/i18n/fr";
import { dateLocale, translate, type Locale, type Message } from "@/lib/i18n/translate";
import { siteTranslator } from "@/lib/i18n/site";

/** The app's own words, in the language of the page: the screens drawn here read like the real ones. */
export function appTranslator(locale: Locale) {
  return (message: Message, values?: Readonly<Record<string, string | number>>) =>
    translate(locale === "fr" ? FR : null, message, values);
}

/** Made-up rows. They hold only what the Claude Code plugin sends (integrations/claude-code/scripts/action.mjs). */
export const ACTIVITY_ROWS: {
  at: string;
  where: "Claude Code" | "Chat";
  action: string;
  detail?: string;
  failed?: boolean;
  seconds: number;
}[] = [
  { at: "2027-01-04T09:46:00Z", where: "Claude Code", action: "Bash", detail: "git commit -m \"Fix the price rounding\"", seconds: 0.3 },
  { at: "2027-01-04T09:45:00Z", where: "Claude Code", action: "Bash", detail: "npm test", seconds: 11.8 },
  { at: "2027-01-04T09:44:00Z", where: "Claude Code", action: "Edit", detail: "src/lib/price.ts", seconds: 0.1 },
  { at: "2027-01-04T09:42:00Z", where: "Claude Code", action: "Bash", detail: "npm test", failed: true, seconds: 12.4 },
  { at: "2027-01-04T09:30:00Z", where: "Chat", action: "web_search", seconds: 1.8 },
];

export function ExampleBadge({ locale }: { locale: Locale }) {
  return (
    <span className="rounded-full border border-quill-border px-2.5 py-0.5 text-xs text-quill-muted">
      {siteTranslator(locale)("Example")}
    </span>
  );
}

/** The Agent activity screen of /settings, with example rows. Keep it in step with src/app/settings/page.tsx. */
export function ActivityPreview({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  const app = appTranslator(locale);
  const when = (at: string) =>
    new Date(at).toLocaleString(dateLocale(locale) ?? "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
  const status = (failed?: boolean) => app(failed ? "Failed" : "Done");

  return (
    <figure className="w-full">
      <div className="rounded-2xl border border-quill-border bg-quill-surface p-4 text-left sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold">{app("Agent activity")}</p>
          <ExampleBadge locale={locale} />
        </div>

        <ul className="mt-2 divide-y divide-quill-border sm:hidden">
          {ACTIVITY_ROWS.map((row) => (
            <li key={row.at} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-mono text-[13px]">{row.action}</p>
                {row.detail && <p className="mt-0.5 break-all font-mono text-xs text-quill-muted">{row.detail}</p>}
                <p className="mt-0.5 text-xs text-quill-muted">
                  {row.where} · {when(row.at)}
                </p>
              </div>
              <span className={`shrink-0 text-sm ${row.failed ? "text-quill-red" : "text-quill-muted"}`}>{status(row.failed)}</span>
            </li>
          ))}
        </ul>

        <table className="mt-3 hidden w-full text-sm sm:table">
          <thead>
            <tr className="border-b border-quill-border text-left text-quill-muted">
              <th scope="col" className="py-2 pr-4 font-medium">{app("When")}</th>
              <th scope="col" className="py-2 pr-4 font-medium">{app("Where")}</th>
              <th scope="col" className="py-2 pr-4 font-medium">{app("Action")}</th>
              <th scope="col" className="py-2 pr-4 font-medium">{app("Status")}</th>
              <th scope="col" className="py-2 text-right font-medium">{app("Duration")}</th>
            </tr>
          </thead>
          <tbody>
            {ACTIVITY_ROWS.map((row) => (
              <tr key={row.at} className="border-b border-quill-border last:border-0">
                <td className="whitespace-nowrap py-2.5 pr-4">{when(row.at)}</td>
                <td className="whitespace-nowrap py-2.5 pr-4">{row.where}</td>
                <td className="py-2.5 pr-4 font-mono text-xs">
                  {row.action}
                  {row.detail && <span className="mt-0.5 block break-all text-quill-muted">{row.detail}</span>}
                </td>
                <td className={`py-2.5 pr-4 ${row.failed ? "text-quill-red" : ""}`}>{status(row.failed)}</td>
                <td className="whitespace-nowrap py-2.5 text-right">{row.seconds.toFixed(1)} s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption className="mx-auto mt-5 max-w-xl text-center">
        <span className="block font-semibold">{t("One log for your agents.")}</span>
        <span className="mt-1.5 block text-sm leading-relaxed text-quill-muted">
          {t("See what ran, when, and whether it worked. Download it as CSV.")}
        </span>
      </figcaption>
    </figure>
  );
}
