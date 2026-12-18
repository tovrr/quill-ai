import { db } from "@/db";
import { modelUsageEvents } from "@/db/schema";
import { and, eq, gte, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  UNPRICED_IMAGE_PRICE_USD,
  UNPRICED_TEXT_PRICE,
  imagePriceEntries,
  textPriceRules,
  type TextPrice,
} from "@/lib/observability/model-prices";
import type { UserTier } from "@/lib/chat/token-budgets";
import { describeErrorForLog } from "@/lib/autopilot/errors";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";

/**
 * Dollar budgets: the most a user's model calls may cost in one calendar month (UTC).
 *
 * The spend is the sum of model_usage_event.estimatedCostUsd for the month. Older rows saved
 * without a cost are priced from their model (savedRowCostSql); unknown models at the highest price.
 * The caps are internal: the user sees a percentage, never an amount. Pro and the trial have
 * the 'pro' line. An active Team plan has its own 'team' line, not Pro's (Omer, 18/12); it
 * becomes per-member budgets with PR 2.2.
 */

/** The budget line a user falls under: their tier, or 'team' for an active Team plan. */
export type BudgetPlan = UserTier | "team";

export const MONTHLY_BUDGET_USD: Readonly<Record<BudgetPlan, number>> = {
  free: 1,
  pro: 15,
  // Its own line, not Pro's: set to the Pro value until per-member budgets exist (PR 2.2).
  team: 15,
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

export function getMonthlyBudgetUsd(tier: BudgetPlan): number {
  return MONTHLY_BUDGET_USD[tier] ?? MONTHLY_BUDGET_USD.free;
}

export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function startOfUtcMonth(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Conservative cost of the prompt alone, before the call: highest input price in the table. */
export function estimateRequestCostUsd(estimatedInputTokens: number): number {
  return (Math.max(0, estimatedInputTokens) / 1_000_000) * UNPRICED_TEXT_PRICE.inputPerMillionUsd;
}

export function evaluateDollarBudget(input: {
  tier: BudgetPlan;
  spentUsd: number;
  estimatedCostUsd: number;
}): DollarBudgetCheck {
  const limitUsd = getMonthlyBudgetUsd(input.tier);
  const spentUsd = Math.max(0, input.spentUsd);
  if (spentUsd + Math.max(0, input.estimatedCostUsd) <= limitUsd) {
    return { allowed: true, spentUsd, limitUsd };
  }

  return { allowed: false, reason: budgetRefusalMessage(input.tier), spentUsd, limitUsd };
}

/** Shown to the user. The caps are internal: no dollar amount here (Omer, 18/12). */
export function budgetRefusalMessage(tier: BudgetPlan): string {
  return tier === "free"
    ? "Monthly usage limit reached. Upgrade to Pro for a higher limit, or wait until the 1st of next month (UTC)."
    : "Monthly usage limit reached. It resets on the 1st of next month (UTC).";
}

export function describeDollarBudget(tier: BudgetPlan, spentUsd: number): DollarBudgetStatus {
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

const usage = modelUsageEvents;

function textCostSql(price: TextPrice): SQL {
  return sql`(COALESCE(${usage.inputTokens}, 0) * ${price.inputPerMillionUsd}::float8 + COALESCE(${usage.outputTokens}, 0) * ${price.outputPerMillionUsd}::float8) / 1000000.0`;
}

/**
 * The cost of a saved row that has no estimatedCostUsd (rows saved before costs were always
 * recorded): priced from its provider and model with the same rules as model-prices.ts, so a
 * known model is not charged at the highest price. Unknown models still are.
 */
export function savedRowCostSql(): SQL {
  const textCases: SQL[] = textPriceRules().map((rule) => {
    switch (rule.kind) {
      case "zero-provider":
        return sql`WHEN ${inArray(usage.provider, [...rule.providers])} THEN 0::float8`;
      case "zero-suffix":
        return sql`WHEN ${usage.provider} = ${rule.provider} AND ${usage.model} LIKE ${`%${rule.suffix}`} THEN 0::float8`;
      case "model":
        return sql`WHEN ${usage.provider} = ${rule.provider} AND ${usage.model} = ${rule.model} THEN ${textCostSql(rule.price)}`;
      case "provider":
        return sql`WHEN ${usage.provider} = ${rule.provider} THEN ${textCostSql(rule.price)}`;
    }
  });
  const imageCases: SQL[] = imagePriceEntries().map(
    (entry) =>
      sql`WHEN ${usage.provider} = ${entry.provider} AND ${usage.model} = ${entry.model} THEN ${usage.imageCount} * ${entry.perImageUsd}::float8`,
  );

  return sql`CASE WHEN ${usage.feature} = 'image' THEN (CASE ${sql.join(imageCases, sql` `)} ELSE ${usage.imageCount} * ${UNPRICED_IMAGE_PRICE_USD}::float8 END) ELSE (CASE ${sql.join(textCases, sql` `)} ELSE ${textCostSql(UNPRICED_TEXT_PRICE)} END) END`;
}

/** The month's spend: saved costs, and rows without one priced by savedRowCostSql. */
export function monthlySpendQuery(userId: string, now: Date = new Date()) {
  return db
    .select({
      total: sql<number>`COALESCE(SUM(COALESCE(${usage.estimatedCostUsd}, ${savedRowCostSql()})), 0)`,
    })
    .from(usage)
    .where(and(eq(usage.userId, userId), gte(usage.createdAt, startOfUtcMonth(now))));
}

export async function getMonthlySpendUsd(userId: string, now: Date = new Date()): Promise<number> {
  const [row] = await monthlySpendQuery(userId, now);
  return Number(row?.total ?? 0);
}

/**
 * The CLI (/api/cli/chat) signs in with one server key, not as a user: its usage is saved
 * without a user id, and its month's spend has its own cap, Pro's value.
 */
export const CLI_ROUTE = "/api/cli/chat";
export const CLI_MONTHLY_BUDGET_USD = MONTHLY_BUDGET_USD.pro;

export async function getCliMonthlySpendUsd(now: Date = new Date()): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`COALESCE(SUM(COALESCE(${usage.estimatedCostUsd}, ${savedRowCostSql()})), 0)`,
    })
    .from(usage)
    .where(and(eq(usage.route, CLI_ROUTE), isNull(usage.userId), gte(usage.createdAt, startOfUtcMonth(now))));
  return Number(row?.total ?? 0);
}

/** Like checkDollarBudget, for the CLI: lets the request through when the database cannot be read. */
export async function checkCliDollarBudget(estimatedCostUsd: number): Promise<DollarBudgetCheck> {
  const limitUsd = CLI_MONTHLY_BUDGET_USD;
  try {
    const spentUsd = Math.max(0, await getCliMonthlySpendUsd());
    if (spentUsd + Math.max(0, estimatedCostUsd) <= limitUsd) return { allowed: true, spentUsd, limitUsd };
    return { allowed: false, reason: budgetRefusalMessage("pro"), spentUsd, limitUsd };
  } catch (error) {
    logBudgetError("cost_budget.read_failed", error);
    return { allowed: true, spentUsd: 0, limitUsd };
  }
}

/** An active Team plan has its own budget line (see the top of this file). Only paid tiers can be Team. */
export async function resolveBudgetPlan(userId: string, tier: UserTier): Promise<BudgetPlan> {
  if (tier !== "pro") return tier;
  const entitlement = await getUserEntitlementByUserId(userId);
  return entitlement?.plan === "team" && entitlement.status === "active" ? "team" : tier;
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
    const plan = await resolveBudgetPlan(userId, tier);
    const spentUsd = await getMonthlySpendUsd(userId);
    return evaluateDollarBudget({ tier: plan, spentUsd, estimatedCostUsd });
  } catch (error) {
    logBudgetError("cost_budget.read_failed", error);
    return { allowed: true, spentUsd: 0, limitUsd: getMonthlyBudgetUsd(tier) };
  }
}

export async function getDollarBudgetStatus(userId: string, tier: UserTier): Promise<DollarBudgetStatus | null> {
  try {
    const plan = await resolveBudgetPlan(userId, tier);
    return describeDollarBudget(plan, await getMonthlySpendUsd(userId));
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
    const plan = await resolveBudgetPlan(userId, tier);
    const spentAfterUsd = await getMonthlySpendUsd(userId);
    const limitUsd = getMonthlyBudgetUsd(plan);
    if (!crossesAlertThreshold(spentAfterUsd - Math.max(0, addedCostUsd), spentAfterUsd, limitUsd)) return false;
    console.info(
      JSON.stringify({
        event: "cost_budget.alert",
        userId,
        tier: plan,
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
