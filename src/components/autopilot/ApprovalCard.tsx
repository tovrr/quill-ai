import Link from "next/link";
import { ClockIcon } from "@heroicons/react/24/outline";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Miella } from "@/components/ui/Miella";
import { describeCron } from "@/lib/autopilot/natural-language";
import type { ApprovalKind, ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";
import type { Message } from "@/lib/i18n/translate";

export const APPROVAL_COPY: Record<ApprovalKind, { text: Message; action: Message; done: Message }> = {
  policy: {
    text: "The tools Autopilot may use changed. Nothing runs until you approve.",
    action: "Approve",
    done: '"{name}" approved.',
  },
  "dry-run": {
    text: "Dry run only. Once turned on, its next run executes for real.",
    action: "Turn on",
    done: '"{name}" turned on.',
  },
};

/** One decision for the workflow's owner, with the prompt and the schedule that it lets run. */
export function ApprovalCard({
  workflow,
  kind,
  busyId,
  onApprove,
}: {
  workflow: ApprovalWorkflow;
  kind: ApprovalKind;
  /** The workflow whose approval is being saved: every card waits for it. */
  busyId: string | null;
  onApprove: (workflow: ApprovalWorkflow, kind: ApprovalKind) => void;
}) {
  const t = useT();
  const { text, action } = APPROVAL_COPY[kind];
  const blocked = kind === "policy";
  const quiet = blocked ? "text-quill-text" : "text-quill-muted";
  return (
    <article
      className={`rounded-2xl border p-4 ${
        blocked ? "border-quill-honey bg-quill-honey-soft" : "border-quill-border bg-quill-surface"
      }`}
    >
      <p className={`flex items-center gap-2 text-[13px] ${quiet}`}>
        {blocked ? <Miella mood="waiting" /> : <ClockIcon className="h-4 w-4" aria-hidden="true" />}
        Autopilot
      </p>
      <h3 className="mt-2 break-words text-[17px] font-semibold leading-snug">{workflow.name}</h3>
      <p className="mt-1 whitespace-pre-line break-words text-sm">{workflow.prompt}</p>
      <p className={`mt-1 text-sm ${quiet}`}>
        {describeCron(workflow.cronExpression, t) ?? workflow.cronExpression} ({workflow.timezone})
      </p>
      <p className={`mt-3 text-sm ${quiet}`}>{t(text)}</p>
      <div className="mt-3 flex gap-2.5">
        <Button asChild variant="outline" className="h-12 flex-1 rounded-xl text-[15px] font-semibold">
          <Link href="/autopilot">{t("Review")}</Link>
        </Button>
        <Button
          type="button"
          disabled={busyId !== null}
          onClick={() => onApprove(workflow, kind)}
          aria-label={t('{action} "{name}"', { action: t(action), name: workflow.name })}
          className="h-12 flex-1 rounded-xl bg-quill-text text-[15px] font-semibold text-quill-bg hover:bg-quill-text/90"
        >
          {busyId === workflow.id ? t("Saving…") : t(action)}
        </Button>
      </div>
    </article>
  );
}
