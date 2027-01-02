"use client";

import { useEffect, useState } from "react";
import { ArrowPathIcon, CheckIcon, MinusIcon } from "@heroicons/react/24/outline";
import { useLocale, useT } from "@/components/LocaleProvider";
import type { BuildPass, BuildProgress } from "@/lib/chat/build-steps";
import type { Message } from "@/lib/i18n/translate";

export const BUILD_STEP_LABELS: Record<BuildPass, Message> = {
  draft: "Writing the first version",
  "second-draft": "Starting again with something simpler",
  restart: "Starting again from your request",
  critic: "Checking it against your request",
  rewrite: "Improving it",
  repair: "Fixing its format",
  "quality-retry": "Improving its quality once more",
  "validation-repair": "Fixing errors in the code",
};

/** What the builder has done so far and what it is doing now, for as long as it has nothing to show. */
export function BuildSteps({ progress }: { progress: BuildProgress }) {
  const t = useT();
  const locale = useLocale();
  const [now, setNow] = useState(progress.startedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - progress.startedAt) / 1000));
  const elapsed = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
  const last = progress.steps.length - 1;

  return (
    <div className="flex flex-col gap-2 text-sm">
      {progress.title && <p className="truncate font-semibold text-quill-text">{progress.title}</p>}
      <div role="status">
        <ol className="flex flex-col gap-2">
          {progress.steps.map(({ pass, failed }, i) => {
            const Icon = i === last ? ArrowPathIcon : failed ? MinusIcon : CheckIcon;
            return (
              <li key={i} className={`flex items-center gap-2.5 ${i === last ? "font-medium text-quill-text" : "text-quill-muted"}`}>
                <Icon className={`h-4 w-4 shrink-0 ${i === last ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
                <span>{t(BUILD_STEP_LABELS[pass])}</span>
                {i < last && <span className="sr-only">{t(failed ? "Not finished" : "Done")}</span>}
              </li>
            );
          })}
        </ol>
      </div>
      {/* Outside the status: a screen reader would read it every second. */}
      <p className="text-xs tabular-nums text-quill-muted">
        {t("Working for {time}", { time: elapsed })}
        {progress.characters ? ` · ${t("{n} characters written", { n: new Intl.NumberFormat(locale).format(progress.characters) })}` : ""}
      </p>
    </div>
  );
}
