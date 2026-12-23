"use client";

import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { canContinueAfter } from "@/lib/agent/incomplete-answer";
import { useSystemText, useT } from "@/components/LocaleProvider";

/** Shown under an answer that was cut. The buttons are there on the latest answer only. */
export function IncompleteAnswerNotice({
  text,
  onContinue,
  onRetry,
}: {
  text: string;
  onContinue?: () => void;
  onRetry?: () => void;
}) {
  const t = useT();
  const systemText = useSystemText();
  const showContinue = Boolean(onContinue) && canContinueAfter(text);
  return (
    <div role="status" className="w-full rounded-2xl border border-quill-border bg-quill-surface px-4 py-3">
      <div className="flex items-start gap-3">
        <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-quill-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-quill-text">{systemText(text)}</p>
          {(showContinue || onRetry) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {showContinue && (
                <Button type="button" size="sm" className="min-h-11 pointer-fine:min-h-8" onClick={onContinue}>
                  {t("Continue")}
                </Button>
              )}
              {onRetry && (
                <Button
                  type="button"
                  size="sm"
                  variant={showContinue ? "ghost" : "default"}
                  className="min-h-11 pointer-fine:min-h-8"
                  onClick={onRetry}
                >
                  {t("Try again")}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
