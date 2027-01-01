"use client";

import { useState, type ComponentType, type SVGProps } from "react";
import {
  AdjustmentsHorizontalIcon,
  ChartBarIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronRightIcon,
  CreditCardIcon,
  LinkIcon,
  ListBulletIcon,
  LockClosedIcon,
  SwatchIcon,
  UserCircleIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { FeedbackDialog } from "@/components/feedback/FeedbackDialog";
import { SettingsModal } from "@/components/ui/SettingsModal";
import type { SettingsSection } from "@/lib/settings/window-view";
import { useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

type Row = { label: Message; value?: string; icon: ComponentType<SVGProps<SVGSVGElement>> } & (
  | { href: string }
  | { section: SettingsSection }
  | { feedback: true }
);

const ROW_CLASS =
  "flex h-auto min-h-13 w-full items-center justify-start gap-3 rounded-none px-4 text-left text-base font-normal text-quill-text hover:bg-quill-surface-2";

/** The phone's entry to every setting: parts of this page, and the preferences of the settings window. */
export function SettingsIndex({ plan, usagePercent }: { plan: string; usagePercent: number | null }) {
  const t = useT();
  const [section, setSection] = useState<SettingsSection | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const groups: { title: Message; rows: Row[] }[] = [
    {
      title: "Control",
      rows: [
        { label: "Agent activity", icon: ListBulletIcon, href: "#agent-activity" },
        { label: "Connections", icon: LinkIcon, href: "#connections" },
        {
          label: "Plan and usage",
          value: usagePercent === null ? plan : `${plan} · ${usagePercent}%`,
          icon: CreditCardIcon,
          href: "#billing",
        },
        { label: "Daily limits", icon: ChartBarIcon, section: "usage" },
      ],
    },
    {
      title: "Preferences",
      rows: [
        { label: "General", icon: AdjustmentsHorizontalIcon, section: "general" },
        { label: "Appearance", icon: SwatchIcon, section: "appearance" },
        { label: "Privacy", icon: LockClosedIcon, section: "privacy" },
        { label: "Account", icon: UserCircleIcon, section: "account" },
      ],
    },
    {
      title: "Help",
      rows: [{ label: "Bug, feedback or idea", icon: ChatBubbleLeftEllipsisIcon, feedback: true }],
    },
  ];

  return (
    <div className="mb-12 flex flex-col gap-5 md:hidden">
      <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight">{t("Settings")}</h1>
      {groups.map((group) => (
        <section key={group.title}>
          <h2 className="mb-2 px-1 text-sm font-medium text-quill-muted">{t(group.title)}</h2>
          <ul className="divide-y divide-quill-border overflow-hidden rounded-2xl border border-quill-border bg-quill-surface">
            {group.rows.map((row) => {
              const Icon = row.icon;
              const content = (
                <>
                  <Icon className="h-5 w-5 shrink-0 text-quill-muted" aria-hidden="true" />
                  <span className="flex-1">{t(row.label)}</span>
                  {row.value && <span className="text-sm text-quill-muted">{row.value}</span>}
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-quill-muted" aria-hidden="true" />
                </>
              );
              return (
                <li key={row.label}>
                  {"href" in row ? (
                    <a href={row.href} className={ROW_CLASS}>
                      {content}
                    </a>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => ("feedback" in row ? setFeedbackOpen(true) : setSection(row.section))}
                      className={ROW_CLASS}
                    >
                      {content}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
      {section && <SettingsModal open initialSection={section} onClose={() => setSection(null)} />}
    </div>
  );
}
