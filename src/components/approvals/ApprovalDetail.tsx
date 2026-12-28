import Link from "next/link";
import { ClockIcon } from "@heroicons/react/24/outline";
import { useDateLocale, useRunText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Miella } from "@/components/ui/Miella";
import { ClampedText } from "@/components/ui/clamped-text";
import { describeCron } from "@/lib/autopilot/natural-language";
import type { ApprovalKind, ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";
import { inEnglish, type Message, type Translate } from "@/lib/i18n/translate";

export type ApprovalRun = {
  id: string;
  workflowId: string;
  status: "success" | "failed" | "refused";
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
};

const RUN_STATUS: Record<ApprovalRun["status"], { label: Message; className: string }> = {
  success: { label: "Success", className: "" },
  failed: { label: "Failed", className: "text-quill-red" },
  refused: { label: "Refused", className: "text-quill-muted" },
};

export function scheduleText(workflow: Pick<ApprovalWorkflow, "cronExpression">, t: Translate = inEnglish): string {
  return describeCron(workflow.cronExpression, t) ?? workflow.cronExpression;
}

function formatDateTime(value: string, locale: string | undefined): string {
  return new Date(value).toLocaleString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The right side of the Approvals page on wide screens. */
export function ApprovalDetail({
  workflow,
  kind,
  text,
  action,
  runs,
  saving,
  disabled,
  onApprove,
}: {
  workflow: ApprovalWorkflow;
  kind: ApprovalKind;
  text: Message;
  action: Message;
  /** Recent runs of this workflow; null when they could not be loaded. */
  runs: ApprovalRun[] | null;
  saving: boolean;
  disabled: boolean;
  onApprove: () => void;
}) {
  const t = useT();
  const runText = useRunText();
  const locale = useDateLocale();
  const nextRun = workflow.nextRunAt ? formatDateTime(workflow.nextRunAt, locale) : "—";
  return (
    <article className="mx-auto w-full max-w-3xl px-10 py-8">
      <div className={kind === "policy" ? "rounded-2xl border border-quill-honey bg-quill-honey-soft p-5" : ""}>
        <p className={`flex items-center gap-2 text-[13px] ${kind === "policy" ? "text-quill-text" : "text-quill-muted"}`}>
          {kind === "policy" ? <Miella mood="waiting" /> : <ClockIcon className="h-4 w-4" aria-hidden="true" />}
          Autopilot
        </p>
        <h2 className="mt-2 break-words text-2xl font-semibold tracking-tight">{workflow.name}</h2>
        <p className="mt-2 text-[15px]">{t(text)}</p>
        <div className="mt-5 flex items-center gap-4">
          <Button
            type="button"
            disabled={disabled}
            onClick={onApprove}
            aria-label={t('{action} "{name}"', { action: t(action), name: workflow.name })}
            className="h-10 rounded-xl bg-quill-text px-5 font-semibold text-quill-bg hover:bg-quill-text/90"
          >
            {saving ? t("Saving…") : t(action)}
          </Button>
          <Link href="/settings#agent-activity" className="text-sm underline underline-offset-4">
            {t("See agent activity")}
          </Link>
        </div>
      </div>

      <dl className="mt-7 grid grid-cols-2 gap-6 border-y border-quill-border py-4 text-sm">
        <div>
          <dt className="text-[13px] text-quill-muted">{t("Schedule")}</dt>
          <dd className="mt-1">
            {scheduleText(workflow, t)} <span className="text-quill-muted">({workflow.timezone})</span>
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-quill-muted">{t("Next run")}</dt>
          <dd className="mt-1">{kind === "policy" ? t("On hold until you approve") : nextRun}</dd>
        </div>
      </dl>

      <h3 className="mb-2 mt-7 text-[13px] text-quill-muted">{t("Prompt")}</h3>
      <p className="whitespace-pre-wrap break-words rounded-xl bg-quill-surface-2 px-4 py-3 text-sm leading-relaxed">
        {workflow.prompt}
      </p>

      {runs && runs.length > 0 && (
        <>
          <h3 className="mb-1 mt-7 text-[13px] text-quill-muted">{t("Run history")}</h3>
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-quill-border text-left text-[13px] text-quill-muted">
                <th scope="col" className="w-44 py-2.5 pr-4 font-normal">{t("When")}</th>
                <th scope="col" className="w-24 py-2.5 pr-4 font-normal">{t("Status")}</th>
                <th scope="col" className="py-2.5 font-normal">{t("Result")}</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-b border-quill-border align-top">
                  <td className="py-3 pr-4">{formatDateTime(run.startedAt, locale)}</td>
                  <td className={`py-3 pr-4 ${RUN_STATUS[run.status].className}`}>{t(RUN_STATUS[run.status].label)}</td>
                  <td className="py-3">
                    <ClampedText markdown={run.status === "success"} text={runText((run.status === "success" ? run.summary : (run.errorMessage ?? run.summary)) ?? "—")} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </article>
  );
}
