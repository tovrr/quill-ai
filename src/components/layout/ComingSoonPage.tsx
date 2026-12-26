"use client";

import { useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import Link from "next/link";
import { ArrowLeftIcon, Bars3Icon } from "@heroicons/react/24/outline";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { Sidebar } from "@/components/layout/Sidebar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";

interface ComingSoonPageProps {
  title: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  heading: string;
  text: string;
  children?: ReactNode;
}

/** The page of a feature that does not work yet: it says so, and offers nothing to set up. */
export function ComingSoonPage({ title, icon: Icon, heading, text, children }: ComingSoonPageProps) {
  const t = useT();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex h-dvh overflow-hidden bg-quill-bg text-quill-text">
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-50 flex w-72 flex-col">
            <Sidebar onClose={() => setSidebarOpen(false)} />
          </div>
        </div>
      )}
      <DesktopSidebar from="lg" />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-quill-border px-4 py-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-lg lg:hidden"
            aria-label={t("Toggle sidebar")}
            onClick={() => setSidebarOpen(true)}
          >
            <Bars3Icon className="h-5 w-5" />
          </Button>
          <Link
            href="/agent"
            aria-label={t("Back to Nirlo")}
            className="hidden rounded-lg p-2 text-quill-muted transition-colors hover:bg-quill-surface hover:text-quill-text md:block"
          >
            <ArrowLeftIcon className="h-4 w-4" />
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>
          <AccountMenu compact="below-lg" />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-none">
          <div className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <Icon className="h-10 w-10 text-quill-muted" aria-hidden="true" />
            <h2 className="text-base font-medium">{heading}</h2>
            <p className="max-w-sm text-sm leading-relaxed text-quill-muted">{text}</p>
            {children}
          </div>
        </div>
        <MobileTabBar />
      </div>
    </div>
  );
}
