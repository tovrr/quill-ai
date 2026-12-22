/** What the Approvals page needs of a workflow from GET /api/autopilot/workflows. */
export type ApprovalWorkflow = {
  id: string;
  name: string;
  mode: "observe" | "active";
  lastRunStatus: "success" | "failed" | "refused" | null;
};

export type ApprovalKind = "policy" | "dry-run";

/**
 * Sorts workflows by the decision they need from their owner. `blocked`: the last run was
 * refused because the tools Autopilot may use changed. `dryRuns`: still a dry run, which its
 * owner may well want to keep. A refused dry run is listed once, as blocked.
 */
export function pendingApprovals<T extends ApprovalWorkflow>(workflows: readonly T[]): { blocked: T[]; dryRuns: T[] } {
  return {
    blocked: workflows.filter((w) => w.lastRunStatus === "refused"),
    dryRuns: workflows.filter((w) => w.lastRunStatus !== "refused" && w.mode === "observe"),
  };
}

/** The body of PATCH /api/autopilot/workflows/[id] that records the owner's approval. */
export function approvalPatch(kind: ApprovalKind): { approvePolicy: true } | { mode: "active" } {
  return kind === "policy" ? { approvePolicy: true } : { mode: "active" };
}
