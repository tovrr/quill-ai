"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  AdjustmentsHorizontalIcon,
  ChartBarIcon,
  CreditCardIcon,
  LinkIcon,
  ListBulletIcon,
  LockClosedIcon,
  SwatchIcon,
  UserCircleIcon,
} from "@heroicons/react/24/outline";
import { DEFAULT_SECTION, sectionFromHash, SETTINGS_TOP_ID, type SettingsSectionId } from "@/lib/settings/sections";
import { useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

const GROUPS = [
  {
    title: "Control",
    items: [
      { id: "agent-activity", label: "Agent activity", icon: ListBulletIcon },
      { id: "connections", label: "Connections", icon: LinkIcon },
      { id: "billing", label: "Plan and usage", icon: CreditCardIcon },
      { id: "limits", label: "Daily limits", icon: ChartBarIcon },
    ],
  },
  {
    title: "Preferences",
    items: [
      { id: "general", label: "General", icon: AdjustmentsHorizontalIcon },
      { id: "appearance", label: "Appearance", icon: SwatchIcon },
      { id: "privacy", label: "Privacy", icon: LockClosedIcon },
      { id: "account", label: "Account", icon: UserCircleIcon },
    ],
  },
] as const satisfies readonly {
  title: Message;
  items: readonly { id: SettingsSectionId; label: Message; icon: typeof LinkIcon }[];
}[];

function subscribeToHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/**
 * Next.js ignores a click on a link such as #connections, and puts back the address it knows at the
 * next router.refresh(): the section would close, with a new key still on screen. Its patched
 * replaceState takes the current address. Returns the way to stop.
 */
export function keepHashOnRefresh(): () => void {
  return subscribeToHash(() => window.history.replaceState(null, "", window.location.href));
}

/**
 * The page scrolls inside an element. After a reload or a step back, a browser puts back the scroll of
 * a whole page only: go to the section of the address, or to the top. Returns the way to stop.
 */
export function followHash(): () => void {
  const show = () => document.getElementById(window.location.hash.slice(1) || SETTINGS_TOP_ID)?.scrollIntoView();
  if (window.location.hash) show();
  return subscribeToHash(show);
}

/** The section named by the address, so a link such as /settings#agent-activity opens it. */
function useCurrentSection(): SettingsSectionId {
  return useSyncExternalStore(
    subscribeToHash,
    () => sectionFromHash(window.location.hash),
    () => DEFAULT_SECTION,
  );
}

/** The list of sections on wide screens; phones have SettingsIndex. */
export function SettingsNav() {
  const t = useT();
  const current = useCurrentSection();
  useEffect(keepHashOnRefresh, []);
  useEffect(followHash, []);
  return (
    <div className="hidden w-62 shrink-0 overflow-y-auto border-r border-quill-border px-3 py-6 md:block">
      <h1 className="mb-5 px-3 text-2xl font-semibold tracking-tight">{t("Settings")}</h1>
      <nav aria-label={t("Settings sections")} className="flex flex-col gap-6">
        {GROUPS.map((group) => (
          <div key={group.title}>
            <h2 className="mb-1.5 px-3 text-[13px] text-quill-muted">{t(group.title)}</h2>
            <ul className="flex flex-col gap-0.5">
              {group.items.map(({ id, label, icon: Icon }) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={current === id ? "true" : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${
                      current === id ? "bg-quill-border/60 font-semibold" : "font-medium hover:bg-quill-border/40"
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                    {t(label)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

/**
 * One section of the settings page. Wide screens show only the one chosen in SettingsNav; phones
 * scroll through all of them, except those that open in the settings window (`desktopOnly`).
 */
export function SettingsSection({
  id,
  title,
  desktopOnly = false,
  children,
}: {
  id: SettingsSectionId;
  title: string;
  desktopOnly?: boolean;
  children: ReactNode;
}) {
  const shown = useCurrentSection() === id;
  return (
    <section
      id={id}
      className={`mb-12 scroll-mt-4 md:mb-0 ${shown ? "" : "md:hidden"} ${desktopOnly ? "max-md:hidden" : ""}`}
    >
      <h2 className="mb-6 text-2xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}
