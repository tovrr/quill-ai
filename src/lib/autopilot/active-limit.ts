import { resolveUserEntitlements } from "@/lib/auth/entitlements";

/**
 * Active workflows one account can have, dry runs included: each one takes a place of the cron.
 *
 * The limit is checked when a workflow is written as active (created, or resumed; see
 * createAutopilotWorkflow and activateAutopilotWorkflowByUserId). An account already over it,
 * after a move from Pro to Free for instance, keeps its workflows running and cannot start
 * another until it is under it.
 */
export const ACTIVE_WORKFLOW_LIMITS = { free: 3, pro: 10 } as const;

export function activeWorkflowLimitText(limit: number): string {
  return `You can have up to ${limit} active workflows. Pause or delete one to start another.`;
}

export async function activeWorkflowLimit(user: { id: string; email?: string }): Promise<number> {
  const { canUsePaidModes } = await resolveUserEntitlements({ userId: user.id, email: user.email });
  return canUsePaidModes ? ACTIVE_WORKFLOW_LIMITS.pro : ACTIVE_WORKFLOW_LIMITS.free;
}
