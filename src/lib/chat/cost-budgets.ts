import { db } from "@/db";
import { modelUsageEvents, userEntitlements, users } from "@/db/schema";
import { and, eq, gt, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import {
  UNPRICED_IMAGE_PRICE_USD,
  UNPRICED_TEXT_PRICE,
  imagePriceEntries,
  textPriceRules,
  type TextPrice,
} from "@/lib/observability/model-prices";
import { isListedAsPaid, listedPaidAccounts } from "@/lib/auth/entitlements";
import type { ChatMode } from "@/lib/chat/model-selection";
import type { UserTier } from "@/lib/chat/token-budgets";
import { describeErrorForLog } from "@/lib/autopilot/errors";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";

/**
 * Dollar budgets: the most a user's model calls may cost in one calendar month (UTC).
 *
 * The spend is the sum of model_usage_event.estimatedCostUsd for the month. Older rows saved
 * without a cost are priced from their model (savedRowCostSql); unknown models at the highest price.
 * The caps are internal: the user sees a percentage, never an amount. The trial opens
 * Pro's features on its own 'trial' line (Omer, 28/12); past it the account goes on in Fast mode on
 * the 'free' line, and that line alone is counted once the trial ends (Omer, 1/1/2027): an account
 * costs trial + free in a month at most. An active Team plan has its own 'team' line,
 * not Pro's (Omer, 18/12); it becomes per-member budgets with PR 2.2.
 *
 * The check before a call is a reservation: see budget-reservations.ts.
 */

/** The budget line a user falls under: their tier, or their plan during a trial and with an active Team plan. */
export type BudgetPlan = UserTier | "trial" | "team";

export const MONTHLY_BUDGET_USD: Readonly<Record<BudgetPlan, number>> = {
  free: 1,
  trial: 2,
  pro: 15,
  // Its own line, not Pro's: set to the Pro value until per-member budgets exist (PR 2.2).
  team: 15,
};

/**
 * The most all model calls together may cost in one day (UTC): every account, guests, Autopilot and
 * the CLI (Omer, 1/1/2027). On top of the budget of each account. Embeddings (OpenAI), web searches
 * and E2B are not model usage and stay outside.
 */
export const SITE_DAILY_BUDGET_USD = 50;

/** The part of it that guests and Free accounts may use together. */
export const SITE_FREE_SHARE = 0.6;

/** Share of the budget at which the user is warned, once a month. */
export const BUDGET_ALERT_RATIO = 0.8;

export type DollarBudgetStatus = {
  spentUsd: number;
  limitUsd: number;
  /** 0 to 100, rounded down. */
  percent: number;
  alert: boolean;
  exhausted: boolean;
  /** The trial has no budget left for Think and Pro modes: it goes on in Fast mode. */
  trialProUsed?: true;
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

/** Shown to the user. The caps are internal: no dollar amount here (Omer, 18/12). */
export function budgetRefusalMessage(): string {
  return "Monthly usage limit reached. It resets on the 1st of next month (UTC).";
}

/** Shown when SITE_DAILY_BUDGET_USD is reached: it is nobody's own limit. */
export function siteBudgetRefusalMessage(): string {
  return "Nirlo has reached its daily limit for all accounts. It starts again at midnight (UTC).";
}

/** Shown when SITE_FREE_SHARE is used up, while the other accounts can go on. */
export function siteFreeShareRefusalMessage(): string {
  return "Nirlo has reached its daily limit for guests and free accounts. It starts again at midnight (UTC).";
}

/**
 * What one call may bring the month's spend to. During the trial, Think and Pro modes stop at the
 * trial's own line; what the Free plan has too (Fast mode, images, Autopilot) goes on to the next one.
 */
export function getCallLimitUsd(plan: BudgetPlan, mode: ChatMode = "fast"): number {
  const limitUsd = getMonthlyBudgetUsd(plan);
  return plan === "trial" && mode === "fast" ? limitUsd + MONTHLY_BUDGET_USD.free : limitUsd;
}

export function describeDollarBudget(tier: BudgetPlan, spentUsd: number): DollarBudgetStatus {
  const limitUsd = getCallLimitUsd(tier);
  const spent = Math.max(0, spentUsd);
  const ratio = limitUsd > 0 ? spent / limitUsd : 1;
  return {
    spentUsd: spent,
    limitUsd,
    percent: Math.min(100, Math.floor(ratio * 100)),
    alert: ratio >= BUDGET_ALERT_RATIO,
    exhausted: ratio >= 1,
    ...(tier === "trial" && spent >= MONTHLY_BUDGET_USD.trial ? { trialProUsed: true as const } : {}),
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

/** Saved costs, and rows without one priced by savedRowCostSql. */
function spendQuery(where: SQL | undefined, trialEndsAt?: Date | null) {
  const cost = sql`COALESCE(${usage.estimatedCostUsd}, ${savedRowCostSql()})`;
  // What the trial could spend on its own line is not taken from the Free plan's.
  const ofTrial = trialEndsAt
    ? sql` - LEAST(${MONTHLY_BUDGET_USD.trial}::float8, COALESCE(SUM(${cost}) FILTER (WHERE ${lt(usage.createdAt, trialEndsAt)}), 0))`
    : sql``;
  return db
    .select({ total: sql<number>`COALESCE(SUM(${cost}), 0)${ofTrial}` })
    .from(usage)
    .where(where);
}

/** The month's spend of an account. With `trialEndsAt`, for a Free plan, without the trial's own line. */
export function monthlySpendQuery(userId: string, now: Date = new Date(), trialEndsAt?: Date | null) {
  return spendQuery(and(eq(usage.userId, userId), gte(usage.createdAt, startOfUtcMonth(now))), trialEndsAt);
}

/** The day's spend of everyone: guests and deleted accounts have rows too, without a user id. */
export function siteDailySpendQuery(now: Date = new Date()) {
  return spendQuery(gte(usage.createdAt, startOfUtcDay(now)));
}

/** The account of the row has a paid plan or a running trial, or is named in the server's settings. */
function paidAccountSql(now: Date): SQL {
  const { ids, emails } = listedPaidAccounts();
  const plan = userEntitlements.plan;
  const hasPlan = db
    .select({ one: sql`1` })
    .from(userEntitlements)
    .where(
      and(
        eq(userEntitlements.userId, usage.userId),
        eq(userEntitlements.status, "active"),
        or(inArray(plan, ["pro", "team"]), and(eq(plan, "trial"), gt(userEntitlements.trialEndsAt, now))),
      ),
    );
  const isListed = db
    .select({ one: sql`1` })
    .from(users)
    .where(
      and(
        eq(users.id, usage.userId),
        or(inArray(sql`lower(${users.id})`, ids), and(eq(users.emailVerified, true), inArray(sql`lower(${users.email})`, emails))),
      ),
    );
  return sql`(EXISTS ${hasPlan} OR EXISTS ${isListed})`;
}

/**
 * The part of the day's spend that counts in SITE_FREE_SHARE: guests, Free accounts and deleted
 * accounts. An account is counted by its plan of now: after a trial, its spend of the day moves here.
 */
export function siteFreeDailySpendQuery(now: Date = new Date()) {
  const isCli = and(eq(usage.route, CLI_ROUTE), isNull(usage.userId));
  return spendQuery(and(gte(usage.createdAt, startOfUtcDay(now)), sql`NOT (${isCli})`, sql`NOT ${paidAccountSql(now)}`));
}

/** The plan an account's calls count under, and its month's spend as that plan counts it. */
export async function resolveAccountBudget(userId: string, tier: UserTier) {
  const plan = await resolveBudgetPlan(userId, tier);
  const trialEndsAt = plan === "free" ? (await getUserEntitlementByUserId(userId))?.trialEndsAt : null;
  return { plan, spend: monthlySpendQuery(userId, new Date(), trialEndsAt) };
}

async function readAccountBudget(userId: string, tier: UserTier): Promise<{ plan: BudgetPlan; spentUsd: number }> {
  const { plan, spend } = await resolveAccountBudget(userId, tier);
  const [row] = await spend;
  return { plan, spentUsd: Number(row?.total ?? 0) };
}

/**
 * The CLI (/api/cli/chat) signs in with one server key, not as a user: its usage is saved
 * without a user id, and its month's spend has its own cap, Pro's value.
 */
export const CLI_ROUTE = "/api/cli/chat";
export const CLI_MONTHLY_BUDGET_USD = MONTHLY_BUDGET_USD.pro;

export function cliMonthlySpendQuery(now: Date = new Date()) {
  return spendQuery(and(eq(usage.route, CLI_ROUTE), isNull(usage.userId), gte(usage.createdAt, startOfUtcMonth(now))));
}

/**
 * A running trial and an active Team plan have their own budget line (see the top of this file); both
 * have the 'pro' tier. An account named in the server's settings keeps Pro's line, whatever its trial row says.
 */
export async function resolveBudgetPlan(userId: string, tier: UserTier): Promise<BudgetPlan> {
  if (tier !== "pro") return tier;
  const entitlement = await getUserEntitlementByUserId(userId);
  if (entitlement?.status !== "active") return tier;
  if (entitlement.plan === "team") return "team";
  const onTrial = entitlement.plan === "trial" && entitlement.trialEndsAt && entitlement.trialEndsAt > new Date();
  return onTrial && !(await isListedAsPaid(userId)) ? "trial" : tier;
}

export async function getDollarBudgetStatus(userId: string, tier: UserTier): Promise<DollarBudgetStatus | null> {
  try {
    const { plan, spentUsd } = await readAccountBudget(userId, tier);
    return describeDollarBudget(plan, spentUsd);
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
    const { plan, spentUsd: spentAfterUsd } = await readAccountBudget(userId, tier);
    const limitUsd = getCallLimitUsd(plan);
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
