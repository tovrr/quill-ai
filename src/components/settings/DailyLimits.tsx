"use client";

import { useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

type Limits = { fast: number; thinking: number; advanced: number };

/** Messages a day in each mode. Think and Pro need a paid plan, so a free account gets no number for them. */
export function DailyLimits({ limits, canUsePaidModes }: { limits: Limits; canUsePaidModes: boolean }) {
  const t = useT();
  const rows: { label: Message; limit: number; open: boolean }[] = [
    { label: "Fast", limit: limits.fast, open: true },
    { label: "Think", limit: limits.thinking, open: canUsePaidModes },
    { label: "Pro", limit: limits.advanced, open: canUsePaidModes },
  ];
  return (
    <ul className="divide-y divide-quill-border rounded-2xl border border-quill-border bg-quill-surface">
      {rows.map((row) => (
        <li key={row.label} className="flex items-center justify-between gap-4 px-4 py-3.5 text-sm">
          <span className="font-medium text-quill-text">{t(row.label)}</span>
          <span className="text-quill-muted">{row.open ? t("{n} a day", { n: row.limit }) : t("With the Pro plan")}</span>
        </li>
      ))}
    </ul>
  );
}
