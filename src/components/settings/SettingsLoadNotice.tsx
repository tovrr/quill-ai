"use client";

import { useT } from "@/components/LocaleProvider";

/** Shown at the top of /settings when one of its reads failed and a fallback is displayed. */
export function SettingsLoadNotice({ show }: { show: boolean }) {
  const t = useT();
  if (!show) return null;
  return (
    <p role="status" className="mb-8 rounded-xl border border-quill-border bg-quill-surface-2 px-4 py-3 text-sm text-quill-muted">
      {t("Some settings could not be loaded. What you see may be incomplete: reload the page in a moment.")}
    </p>
  );
}
