"use client";

import type { Ref } from "react";
import { EyeIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { useDateLocale, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import type { Message } from "@/lib/i18n/translate";

export interface ArtifactVersion {
  id: string;
  title: string;
  artifactType: "page" | "react-app" | "nextjs-bundle" | "document";
  chatId: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
}

export const TYPE_LABELS: Record<ArtifactVersion["artifactType"], Message> = {
  page: "Page",
  "react-app": "React App",
  "nextjs-bundle": "Next.js Bundle",
  document: "Document",
};

export function formatDate(dateString: string, locale: string | undefined) {
  const d = new Date(dateString);
  return d.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Below `lg` there is room for one panel: the preview takes the place of the list until it is closed. */
export function ArtifactPreview({
  version,
  onClose,
  closeButtonRef,
}: {
  version: ArtifactVersion | null;
  onClose: () => void;
  closeButtonRef?: Ref<HTMLButtonElement>;
}) {
  const t = useT();
  const locale = useDateLocale();
  if (!version) {
    return (
      <div className="hidden flex-1 flex-col items-center justify-center gap-3 text-quill-muted lg:flex">
        <EyeIcon className="h-10 w-10" />
        <p className="text-sm">{t("Select a version to preview")}</p>
      </div>
    );
  }

  const { html } = version.payload;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-quill-border px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{version.title}</p>
          <p className="truncate text-xs text-quill-muted">
            {t(TYPE_LABELS[version.artifactType])} · {formatDate(version.createdAt, locale)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {version.chatId && (
            // A plain link: the chat page reads its address only when it loads.
            <a
              href={`/agent?chat=${encodeURIComponent(version.chatId)}`}
              className="flex items-center gap-1 rounded border border-quill-border px-2 py-1 text-xs text-quill-muted transition-colors hover:bg-quill-surface hover:text-quill-text"
            >
              <EyeIcon className="h-3.5 w-3.5" /> {t("Open chat")}
            </a>
          )}
          <Button
            ref={closeButtonRef}
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t("Close preview")}
            className="h-11 w-11 rounded text-quill-muted pointer-fine:h-7 pointer-fine:w-7"
          >
            <XMarkIcon className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-auto">
        {version.artifactType === "page" && typeof html === "string" ? (
          <PreviewFrame
            key={version.id}
            html={html}
            chatId={version.chatId}
            className="h-full w-full border-0"
            title={t("Artifact preview")}
          />
        ) : (
          <pre className="h-full overflow-auto whitespace-pre-wrap wrap-anywhere p-4 font-mono text-xs text-quill-text">
            {JSON.stringify(version.payload, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}
