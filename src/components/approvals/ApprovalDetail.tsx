import Link from "next/link";
import { ClockIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { describeCron } from "@/lib/autopilot/natural-language";
import type { ApprovalKind, ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";

/** A workflow as GET /api/autopilot/workflows returns it: what the detail shows besides the decision. */
export type ApprovalWorkflowDetail = ApprovalWorkflow & {
  prompt: string;
  cronExpression: string;
  timezone: string;
  status: "active" | "paused";
  nextRunAt: string | null;
};

export type ApprovalRun = {
  id: string;
  workflowId: string;
  status: "success" | "failed" | "refused";
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
};

const RUN_STATUS: Record<ApprovalRun["status"], { label: string; className: string }> = {
  success: { label: "Success", className: "" },
  failed: { label: "Failed", className: "text-quill-red" },
  refused: { label: "Refused", className: "text-quill-yellow" },
};

export function scheduleText(workflow: Pick<ApprovalWorkflowDetail, "cronExpression">): string {
  return describeCron(workflow.cronExpression) ?? workflow.cronExpression;
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function nextRunText(workflow: ApprovalWorkflowDetail, kind: ApprovalKind): string {
  if (kind === "policy") return "On hold until you approve";
  if (workflow.status === "paused") return "Paused";
  return workflow.nextRunAt ? formatDateTime(workflow.nextRunAt) : "—";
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
  workflow: ApprovalWorkflowDetail;
  kind: ApprovalKind;
  text: string;
  action: string;
  /** Recent runs of this workflow; null when they could not be loaded. */
  runs: ApprovalRun[] | null;
  saving: boolean;
  disabled: boolean;
  onApprove: () => void;
}) {
  return (
    <article className="mx-auto w-full max-w-3xl px-10 py-8">
      <p className="flex items-center gap-2 text-[13px] text-quill-muted">
        <ClockIcon className="h-4 w-4" aria-hidden="true" />
        Autopilot
      </p>
      <h2 className="mt-2 break-words text-2xl font-semibold tracking-tight">{workflow.name}</h2>
      <p className="mt-2 text-[15px]">{text}</p>
      <div className="mt-5 flex items-center gap-4">
        <Button
          type="button"
          disabled={disabled}
          onClick={onApprove}
          aria-label={`${action} "${workflow.name}"`}
          className="h-10 rounded-xl bg-quill-text px-5 font-semibold text-quill-bg hover:bg-quill-text/90"
        >
          {saving ? "Saving…" : action}
        </Button>
        <Link href="/settings#agent-activity" className="text-sm underline underline-offset-4">
          See agent activity
        </Link>
      </div>

      <dl className="mt-7 grid grid-cols-2 gap-6 border-y border-quill-border py-4 text-sm">
        <div>
          <dt className="text-[13px] text-quill-muted">Schedule</dt>
          <dd className="mt-1">
            {scheduleText(workflow)} <span className="text-quill-muted">({workflow.timezone})</span>
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-quill-muted">Next run</dt>
          <dd className="mt-1">{nextRunText(workflow, kind)}</dd>
        </div>
      </dl>

      <h3 className="mb-2 mt-7 text-[13px] text-quill-muted">Prompt</h3>
      <p className="whitespace-pre-wrap break-words rounded-xl bg-quill-surface-2 px-4 py-3 text-sm leading-relaxed">
        {workflow.prompt}
      </p>

      {runs && runs.length > 0 && (
        <>
          <h3 className="mb-1 mt-7 text-[13px] text-quill-muted">Run history</h3>
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-quill-border text-left text-[13px] text-quill-muted">
                <th scope="col" className="w-44 py-2.5 pr-4 font-normal">When</th>
                <th scope="col" className="w-24 py-2.5 pr-4 font-normal">Status</th>
                <th scope="col" className="py-2.5 font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-b border-quill-border align-top">
                  <td className="py-3 pr-4">{formatDateTime(run.startedAt)}</td>
                  <td className={`py-3 pr-4 ${RUN_STATUS[run.status].className}`}>{RUN_STATUS[run.status].label}</td>
                  <td className="py-3">
                    <span className="line-clamp-2 break-words">
                      {(run.status === "success" ? run.summary : (run.errorMessage ?? run.summary)) ?? "—"}
                    </span>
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
