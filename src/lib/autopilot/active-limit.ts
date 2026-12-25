import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { countActiveAutopilotWorkflows } from "@/lib/data/db-helpers";

/** Active workflows one account can have, dry runs included: each one takes a place of the cron. */
export const ACTIVE_WORKFLOW_LIMITS = { free: 3, pro: 10 } as const;

export function activeWorkflowLimitText(limit: number): string {
  return `You can have up to ${limit} active workflows. Pause or delete one to start another.`;
}

/**
 * The refusal when one more workflow would go over the limit of the plan, or null. Asked only when
 * a workflow starts (created, or resumed): an account already over the limit, after a move from Pro
 * to Free for instance, keeps its workflows running and cannot start another until it is under it.
 * Two requests at the same instant can both pass, which leaves one workflow too many.
 */
export async function activeWorkflowRefusal(user: { id: string; email?: string }): Promise<string | null> {
  const active = await countActiveAutopilotWorkflows(user.id);
  // Under the lowest limit, the plan does not matter.
  if (active < ACTIVE_WORKFLOW_LIMITS.free) return null;
  const { canUsePaidModes } = await resolveUserEntitlements({ userId: user.id, email: user.email });
  const limit = canUsePaidModes ? ACTIVE_WORKFLOW_LIMITS.pro : ACTIVE_WORKFLOW_LIMITS.free;
  return active < limit ? null : activeWorkflowLimitText(limit);
}
