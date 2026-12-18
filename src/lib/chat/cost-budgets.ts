import { db } from "@/db";
import { modelUsageEvents } from "@/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { UNPRICED_IMAGE_PRICE_USD, UNPRICED_TEXT_PRICE } from "@/lib/observability/model-prices";
import type { UserTier } from "@/lib/chat/token-budgets";
import { describeErrorForLog } from "@/lib/autopilot/errors";

/**
 * Dollar budgets: the most a user's model calls may cost in one calendar month (UTC).
 *
 * The spend is the sum of model_usage_event.estimatedCostUsd for the month. Older rows saved
 * without a cost are counted at the highest price (model-prices.ts), never at zero.
 * Every paid plan (Pro, Team, trial) has the 'pro' budget, like the token budgets.
 */
export const MONTHLY_BUDGET_USD: Readonly<Record<UserTier, number>> = {
  free: 1,
  pro: 15,
};

/** Share of the budget at which the user is warned, once a month. */
export const BUDGET_ALERT_RATIO = 0.8;

export type DollarBudgetCheck = {
  allowed: boolean;
  reason?: string;
  spentUsd: number;
  limitUsd: number;
};

export type DollarBudgetStatus = {
  spentUsd: number;
  limitUsd: number;
  /** 0 to 100, rounded down. */
  percent: number;
  alert: boolean;
  exhausted: boolean;
};

// The error class and code only: a query error message carries the SQL parameters.
function logBudgetError(event: string, error: unknown): void {
  console.error(JSON.stringify({ event, ...describeErrorForLog(error) }));
}

export function getMonthlyBudgetUsd(tier: UserTier): number {
  return MONTHLY_BUDGET_USD[tier] ?? MONTHLY_BUDGET_USD.free;
}

export function startOfUtcMonth(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** Conservative cost of the prompt alone, before the call: highest input price in the table. */
export function estimateRequestCostUsd(estimatedInputTokens: number): number {
  return (Math.max(0, estimatedInputTokens) / 1_000_000) * UNPRICED_TEXT_PRICE.inputPerMillionUsd;
}

export function evaluateDollarBudget(input: {
  tier: UserTier;
  spentUsd: number;
  estimatedCostUsd: number;
}): DollarBudgetCheck {
  const limitUsd = getMonthlyBudgetUsd(input.tier);
  const spentUsd = Math.max(0, input.spentUsd);
  if (spentUsd + Math.max(0, input.estimatedCostUsd) <= limitUsd) {
    return { allowed: true, spentUsd, limitUsd };
  }

  const amounts = `${formatUsd(Math.min(spentUsd, limitUsd))} of ${formatUsd(limitUsd)}`;
  const reason =
    input.tier === "free"
      ? `Monthly spending limit reached (${amounts}). Upgrade to Pro for a higher limit, or wait until the 1st of next month (UTC).`
      : `Monthly spending limit reached (${amounts}). It resets on the 1st of next month (UTC).`;
  return { allowed: false, reason, spentUsd, limitUsd };
}

export function describeDollarBudget(tier: UserTier, spentUsd: number): DollarBudgetStatus {
  const limitUsd = getMonthlyBudgetUsd(tier);
  const spent = Math.max(0, spentUsd);
  const ratio = limitUsd > 0 ? spent / limitUsd : 1;
  return {
    spentUsd: spent,
    limitUsd,
    percent: Math.min(100, Math.floor(ratio * 100)),
    alert: ratio >= BUDGET_ALERT_RATIO,
    exhausted: ratio >= 1,
  };
}

/** True only for the call that takes the month's spend from under the alert line to over it. */
export function crossesAlertThreshold(spentBeforeUsd: number, spentAfterUsd: number, limitUsd: number): boolean {
  const line = limitUsd * BUDGET_ALERT_RATIO;
  return spentBeforeUsd < line && spentAfterUsd >= line;
}

export async function getMonthlySpendUsd(userId: string, now: Date = new Date()): Promise<number> {
  const unpricedTextCost = sql`(COALESCE(${modelUsageEvents.inputTokens}, 0) * ${UNPRICED_TEXT_PRICE.inputPerMillionUsd}::float8 + COALESCE(${modelUsageEvents.outputTokens}, 0) * ${UNPRICED_TEXT_PRICE.outputPerMillionUsd}::float8) / 1000000.0`;
  const unpricedImageCost = sql`${modelUsageEvents.imageCount} * ${UNPRICED_IMAGE_PRICE_USD}::float8`;

  const [row] = await db
    .select({
      total: sql<number>`COALESCE(SUM(COALESCE(${modelUsageEvents.estimatedCostUsd}, CASE WHEN ${modelUsageEvents.feature} = 'image' THEN ${unpricedImageCost} ELSE ${unpricedTextCost} END)), 0)`,
    })
    .from(modelUsageEvents)
    .where(and(eq(modelUsageEvents.userId, userId), gte(modelUsageEvents.createdAt, startOfUtcMonth(now))));

  return Number(row?.total ?? 0);
}

/**
 * Checked before each model call, next to checkTokenBudget. Like it, it lets the request
 * through when the database cannot be read, so an outage does not stop the chat.
 */
export async function checkDollarBudget(
  userId: string,
  tier: UserTier,
  estimatedCostUsd: number,
): Promise<DollarBudgetCheck> {
  try {
    const spentUsd = await getMonthlySpendUsd(userId);
    return evaluateDollarBudget({ tier, spentUsd, estimatedCostUsd });
  } catch (error) {
    logBudgetError("cost_budget.read_failed", error);
    return { allowed: true, spentUsd: 0, limitUsd: getMonthlyBudgetUsd(tier) };
  }
}

export async function getDollarBudgetStatus(userId: string, tier: UserTier): Promise<DollarBudgetStatus | null> {
  try {
    return describeDollarBudget(tier, await getMonthlySpendUsd(userId));
  } catch (error) {
    logBudgetError("cost_budget.read_failed", error);
    return null;
  }
}

/**
 * Called after a call's cost is saved. Reports the 80 % alert once a month: only the call that
 * crosses the line does it. The alert is a server log line today; the user sees it in /settings.
 */
export async function reportBudgetAlertIfCrossed(userId: string, tier: UserTier, addedCostUsd: number): Promise<boolean> {
  try {
    const spentAfterUsd = await getMonthlySpendUsd(userId);
    const limitUsd = getMonthlyBudgetUsd(tier);
    if (!crossesAlertThreshold(spentAfterUsd - Math.max(0, addedCostUsd), spentAfterUsd, limitUsd)) return false;
    console.info(
      JSON.stringify({
        event: "cost_budget.alert",
        userId,
        tier,
        threshold: BUDGET_ALERT_RATIO,
        spentUsd: Number(spentAfterUsd.toFixed(4)),
        limitUsd,
      }),
    );
    return true;
  } catch (error) {
    logBudgetError("cost_budget.alert_failed", error);
    return false;
  }
}
