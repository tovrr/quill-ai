"use client";

import { Suspense } from "react";
import { ViewColumnsIcon } from "@heroicons/react/24/outline";
import { Sidebar } from "@/components/layout/Sidebar";
import { Button } from "@/components/ui/button";
import { useSidebarHidden } from "@/lib/ui-layout";
import { useT } from "@/components/LocaleProvider";

/** The sidebar of the wide screens. Hidden, it leaves a narrow strip with the button that brings it back. */
export function DesktopSidebar({
  from = "md",
  approvalWaiting,
}: {
  from?: "md" | "lg";
  /** What the page already knows, so the dot follows an approval at once. */
  approvalWaiting?: boolean;
}) {
  const t = useT();
  const [hidden, setHidden] = useSidebarHidden();
  const shown = from === "lg" ? "hidden lg:block" : "hidden md:block";

  if (hidden) {
    return (
      <div className={`${shown} h-full w-13 shrink-0 border-r border-quill-border bg-quill-surface-2 px-2 py-3`}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setHidden(false)}
          aria-label={t("Show sidebar")}
          title={t("Show sidebar")}
          className="size-9 rounded-lg text-quill-muted hover:bg-quill-surface hover:text-quill-text"
        >
          <ViewColumnsIcon className="h-4.5 w-4.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <div className={`${shown} h-full w-64 shrink-0`}>
      <Suspense fallback={<div className="h-full w-full bg-quill-surface-2" aria-hidden="true" />}>
        <Sidebar onHide={() => setHidden(true)} approvalWaiting={approvalWaiting} />
      </Suspense>
    </div>
  );
}
