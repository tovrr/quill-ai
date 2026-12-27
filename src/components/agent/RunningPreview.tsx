"use client";

import { useState } from "react";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";

/** Hands an error of the creation to the builder. */
export function FixErrorButton({ error, onFix }: { error: string; onFix: (error: string) => void }) {
  const t = useT();
  return (
    <Button
      type="button"
      onClick={() => onFix(error)}
      className="h-auto min-h-11 shrink-0 rounded-lg bg-quill-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-quill-accent md:min-h-8"
    >
      {t("Fix with Nirlo")}
    </Button>
  );
}

/** The bar above a creation that has an error. */
export function PreviewErrorBar({ error, onFix }: { error: string; onFix: (error: string) => void }) {
  const t = useT();
  return (
    <div role="status" className="flex items-center gap-3 border-b border-quill-border bg-quill-surface px-4 py-2">
      <ExclamationTriangleIcon className="h-4 w-4 shrink-0 text-quill-accent-2" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-quill-text">{t("This creation has an error.")}</p>
        <p className="truncate font-mono text-[11px] text-quill-muted" title={error}>
          {error}
        </p>
      </div>
      <FixErrorButton error={error} onFix={onFix} />
    </div>
  );
}

/** A creation that runs in the Canvas. Pass the HTML as `key` too: a new version starts without the old error. */
export function RunningPreview({
  html,
  title,
  className,
  chatId,
  onFixError,
}: {
  html: string;
  title: string;
  className?: string;
  chatId?: string | null;
  /** Absent when the builder would not work on this creation. */
  onFixError?: (error: string) => void;
}) {
  // The first error only: the next ones often come from it.
  const [error, setError] = useState<string | null>(null);
  const [keepFirst] = useState(() => (next: string) => setError((current) => current ?? next));

  return (
    <div className="flex h-full w-full flex-col">
      {error && onFixError && <PreviewErrorBar error={error} onFix={onFixError} />}
      <div className="min-h-0 flex-1">
        <PreviewFrame html={html} chatId={chatId} title={title} className={className} onError={keepFirst} />
      </div>
    </div>
  );
}
