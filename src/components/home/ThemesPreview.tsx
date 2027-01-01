import Link from "next/link";
import type { SiteTranslate } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";
import { THEMES, type ThemeTrade } from "@/lib/themes/catalog";

const TRADES = { repair: "Repair shop", restaurant: "Restaurant" } as const satisfies Record<ThemeTrade, string>;

/** A picture of each finished site, under the chat. Each one opens its theme. They load only near the screen. */
export function ThemesPreview({ locale, t }: { locale: Locale; t: SiteTranslate }) {
  const page = sitePath(locale, "/templates");
  return (
    <div className="relative mt-14 flex w-full max-w-5xl flex-col items-center sm:mt-16">
      <h3 className="text-balance text-center text-lg font-semibold sm:text-xl">{t("Or start from a ready-made site.")}</h3>
      <ul className="mt-5 grid w-full grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {THEMES.map((theme) => (
          <li key={theme.id}>
            <Link href={`${page}?theme=${theme.id}`} className="group block">
              {/* eslint-disable-next-line @next/next/no-img-element -- already small, and the optimizer is a paid call */}
              <img
                src={`/home/themes/${theme.id}-${locale}.webp`}
                alt=""
                width={560}
                height={420}
                loading="lazy"
                decoding="async"
                className="aspect-4/3 w-full rounded-xl border border-quill-border-2 object-cover transition-colors group-hover:border-quill-accent"
              />
              <span className="mt-2 block text-sm font-medium">{theme.name}</span>
              <span className="block text-xs text-quill-muted">{t(TRADES[theme.trade])}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href={page}
        className="mt-6 flex h-11 items-center rounded-xl border border-quill-border-2 bg-quill-bg px-5 text-sm font-medium transition-all hover:bg-quill-border"
      >
        {t("See the themes")}
      </Link>
    </div>
  );
}
