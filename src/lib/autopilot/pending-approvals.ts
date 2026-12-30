import { readApiError } from "@/lib/autopilot/api-error";
import { inEnglish, type Translate } from "@/lib/i18n/translate";

/** What the Approvals page needs of a workflow from GET /api/autopilot/workflows. */
export type ApprovalWorkflow = {
  id: string;
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  status: "active" | "paused";
  mode: "observe" | "active";
  lastRunStatus: "success" | "failed" | "refused" | null;
  nextRunAt: string | null;
};

export type ApprovalKind = "policy" | "dry-run";

/**
 * Sorts workflows by the decision they need from their owner. `blocked`: the last run was
 * refused because the tools Autopilot may use changed. `dryRuns`: still a dry run, which its
 * owner may well want to keep. A refused dry run is listed once, as blocked. A paused workflow
 * has no next run, so it waits for nothing until its owner resumes it on /autopilot.
 */
export function pendingApprovals<T extends ApprovalWorkflow>(workflows: readonly T[]): { blocked: T[]; dryRuns: T[] } {
  const running = workflows.filter((w) => w.status === "active");
  return {
    blocked: running.filter((w) => w.lastRunStatus === "refused"),
    dryRuns: running.filter((w) => w.lastRunStatus !== "refused" && w.mode === "observe"),
  };
}

/**
 * Whether the next runs of a workflow go through. After a refused run they do not, until its owner
 * approves: /autopilot then shows it as paused, as its alert says.
 */
export function willRun({ status, lastRunStatus }: Pick<ApprovalWorkflow, "status" | "lastRunStatus">): boolean {
  return status === "active" && lastRunStatus !== "refused";
}

/** The body of PATCH /api/autopilot/workflows/[id] that records the owner's approval. */
export function approvalPatch(kind: ApprovalKind): { approvePolicy: true } | { mode: "active" } {
  return kind === "policy" ? { approvePolicy: true } : { mode: "active" };
}

/** The question asked before an approval is sent, the same on /approvals and /autopilot. */
export function approvalQuestion(kind: ApprovalKind, name: string, t: Translate = inEnglish): string {
  return kind === "policy"
    ? t('Approve the current tool policy for "{name}" and let it run again?', { name })
    : t('Switch "{name}" to active? Its next run will execute for real.', { name });
}

export async function loadApprovalWorkflows(): Promise<ApprovalWorkflow[]> {
  const res = await fetch("/api/autopilot/workflows", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load the workflows");
  return ((await res.json()) as { workflows: ApprovalWorkflow[] }).workflows;
}

export type ApprovalOutcome = { ok: true; workflow: ApprovalWorkflow } | { ok: false; error: string };

/** Records the owner's approval, once they have confirmed it. */
export async function sendApproval(workflow: ApprovalWorkflow, kind: ApprovalKind): Promise<ApprovalOutcome> {
  const fallback = `Could not update "${workflow.name}". Please try again.`;
  try {
    const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(approvalPatch(kind)),
    });
    if (!res.ok) return { ok: false, error: await readApiError(res, fallback) };
    return { ok: true, workflow: ((await res.json()) as { workflow: ApprovalWorkflow }).workflow };
  } catch {
    return { ok: false, error: fallback };
  }
}
