"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType, SVGProps } from "react";
import {
  AdjustmentsHorizontalIcon,
  ChatBubbleLeftIcon,
  CpuChipIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { loadAnewIfNeeded } from "@/lib/chat/open-conversation";
import { useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

type Tab = { label: Message; href: string; icon: ComponentType<SVGProps<SVGSVGElement>> };

export const MOBILE_TABS: readonly Tab[] = [
  { label: "Chat", href: "/agent", icon: ChatBubbleLeftIcon },
  { label: "Agents", href: "/autopilot", icon: CpuChipIcon },
  { label: "Approvals", href: "/approvals", icon: ShieldCheckIcon },
  { label: "Settings", href: "/settings", icon: AdjustmentsHorizontalIcon },
];

/**
 * The phone's main navigation; from `md` the sidebar takes over. It hides when the page is very
 * short: an open keyboard that shrinks the page (Android app), or a phone held sideways.
 */
export function MobileTabBar({ className = "" }: { className?: string }) {
  const t = useT();
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("Main")}
      className={`pb-safe shrink-0 border-t border-quill-border bg-quill-bg md:hidden [@media(max-height:500px)]:hidden ${className}`}
    >
      <ul className="flex px-2 py-1">
        {MOBILE_TABS.map(({ label, href, icon: Icon }) => {
          const active = pathname === href;
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                onClick={(event) => loadAnewIfNeeded(event, href)}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-13 flex-col items-center justify-center gap-1 rounded-xl text-xs ${
                  active ? "font-semibold text-quill-text" : "font-medium text-quill-muted"
                }`}
              >
                <Icon className="h-5.5 w-5.5" strokeWidth={active ? 2.1 : 1.6} aria-hidden="true" />
                {t(label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
