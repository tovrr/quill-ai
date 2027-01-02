import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitCounters } from "@/db/schema";
import { isListedAsPaid } from "@/lib/auth/entitlements";
import { describeErrorForLog } from "@/lib/autopilot/errors";
import {
  CLI_MONTHLY_BUDGET_USD,
  SITE_DAILY_BUDGET_USD,
  SITE_FREE_SHARE,
  budgetRefusalMessage,
  cliMonthlySpendQuery,
  getCallLimitUsd,
  resolveAccountBudget,
  siteBudgetRefusalMessage,
  siteDailySpendQuery,
  siteFreeDailySpendQuery,
  siteFreeShareRefusalMessage,
} from "@/lib/chat/cost-budgets";
import type { ChatMode } from "@/lib/chat/model-selection";
import { TRIAL_PRO_USED_TEXT } from "@/lib/chat/trial-notice";
import type { UserTier } from "@/lib/chat/token-budgets";
import { estimateTextCostUsd } from "@/lib/observability/model-prices";

/**
 * Reservations on the dollar budgets (cost-budgets.ts): the month of the account, and the day of the site.
 *
 * A call's real cost is known, and saved, only once it ends. Its expected cost is reserved before
 * it starts, so that calls running at the same time count each other. recordModelUsage releases
 * the reservation once the real cost is saved; releaseBudget does it for a call that failed.
 *
 * A reservation is a row of rate_limit_counter: `count` is the amount in millionths of a dollar.
 * One that is never released (the server stopped) ends by itself at `resetAt`, and the hourly
 * purge deletes the row.
 */

export type BudgetReservation = { key: string };

export type BudgetReservationResult = {
  allowed: boolean;
  /** Shown to the user when refused: no amount in it. */
  reason?: string;
  /** Null when refused, and when the database could not be used. */
  reservation: BudgetReservation | null;
  /** True when refused by the daily budget of the site, or by its part for guests and Free accounts, not by the account's own. */
  siteLimit?: true;
  /** True when allowed only because the database could not be used: nothing was checked. */
  unverified?: true;
};

/** Longer than any call: the chat stops at 300 s and the CLI at 60 s (maxDuration), an Autopilot workflow at 50 s. */
export const RESERVATION_TTL_MS = 6 * 60_000;

/** The answer length expected per model call, thinking included. An estimate: answers are not cut to it. */
export const EXPECTED_OUTPUT_TOKENS: Readonly<Record<ChatMode, number>> = {
  fast: 2_000,
  thinking: 4_000,
  advanced: 6_000,
};

/** The longest answer a Gemini model writes unless a call asks for more, which none does here. */
export const MAX_ANSWER_TOKENS = 65_536;

/** Draft, critic and rewrite: the passes every two-pass build runs. */
export const BUILDER_CALLS = 3;

/** What a request is expected to cost, at the price of the model that will answer it. */
export function estimateCallCostUsd(input: {
  provider: string;
  model: string;
  mode: ChatMode;
  inputTokens: number;
  /** Expected on top of the usual answer: a whole page, for instance. Up to MAX_ANSWER_TOKENS in all. */
  extraOutputTokens?: number;
  calls?: number;
}): number {
  const perCall = estimateTextCostUsd({
    provider: input.provider,
    model: input.model,
    inputTokens: input.inputTokens,
    outputTokens: Math.min(EXPECTED_OUTPUT_TOKENS[input.mode] + (input.extraOutputTokens ?? 0), MAX_ANSWER_TOKENS),
  });
  return perCall * (input.calls ?? 1);
}

const counters = rateLimitCounters;

/** Every reservation has a key that starts with it, and no other counter does. */
const ALL_RESERVATIONS = "budget:";
/** The reservations of guests and Free accounts end with it: they also count in SITE_FREE_SHARE. */
const FREE_SUFFIX = ":free";

/** What the owner of a call may spend. Null for a guest: only the daily budget of the site applies. */
type OwnBudget = { spend: { getSQL(): SQL }; limitUsd: number; refusal?: string } | null;

/** Whether a cost fits in a limit, on top of the spend and of the reservations whose key starts with `prefix` and ends with `suffix`. */
function fitsSql(spend: { getSQL(): SQL }, prefix: string, costMicros: number, limitUsd: number, suffix = ""): SQL {
  const held = sql`(SELECT COALESCE(SUM(${counters.count}), 0) FROM ${counters} WHERE starts_with(${counters.key}, ${prefix}) AND right(${counters.key}, ${suffix.length}::integer) = ${suffix} AND ${counters.resetAt} > now())`;
  return sql`(${spend.getSQL()})::float8 + (${held} + ${costMicros}::integer)::float8 / 1000000 <= ${limitUsd}::float8`;
}

const toMicros = (usd: number) => Math.ceil(Math.max(0, usd) * 1_000_000);

/**
 * Two statements for one transaction. The lock makes simultaneous reservations wait for each
 * other, whoever they are for, as they share the daily budget of the site; the second statement
 * then reads the spend and the reservations as the previous one left them. It must be a separate
 * statement: a statement reads the data as it was when it started.
 *
 * The second one inserts the reservation when the call fits in every budget, and says which fits.
 */
export function reserveBudgetQueries(input: {
  owner: string;
  key: string;
  own: OwnBudget;
  /** A guest or a Free account. */
  free: boolean;
  estimatedCostUsd: number;
}): [SQL, SQL] {
  const { own } = input;
  const micros = toMicros(input.estimatedCostUsd);
  const ownFits = own ? fitsSql(own.spend, ownerPrefix(input.owner), micros, own.limitUsd) : sql`true`;
  const siteFits = fitsSql(siteDailySpendQuery(), ALL_RESERVATIONS, micros, SITE_DAILY_BUDGET_USD);
  const freeFits = input.free
    ? fitsSql(siteFreeDailySpendQuery(), ALL_RESERVATIONS, micros, SITE_DAILY_BUDGET_USD * SITE_FREE_SHARE, FREE_SUFFIX)
    : sql`true`;
  return [
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${ALL_RESERVATIONS}, 0))`,
    sql`WITH budget AS MATERIALIZED (SELECT ${ownFits} AS own_fits, ${siteFits} AS site_fits, ${freeFits} AS free_fits), held AS (INSERT INTO ${counters} ("key", "count", "resetAt") SELECT ${input.key}::text, ${micros}::integer, now() + ${RESERVATION_TTL_MS}::integer * interval '1 millisecond' FROM budget WHERE own_fits AND site_fits AND free_fits) SELECT own_fits, site_fits, free_fits FROM budget`,
  ];
}

function ownerPrefix(owner: string): string {
  return `${ALL_RESERVATIONS}${owner}:`;
}

async function reserve(input: { owner: string; own: OwnBudget; free: boolean; estimatedCostUsd: number }): Promise<BudgetReservationResult> {
  const key = `${ownerPrefix(input.owner)}${crypto.randomUUID()}${input.free ? FREE_SUFFIX : ""}`;
  const [lock, insert] = reserveBudgetQueries({ ...input, key });
  const [, { rows }] = await db.batch([db.execute(lock), db.execute(insert)]);
  const fits = rows[0] as { own_fits: boolean; site_fits: boolean; free_fits: boolean };
  // The owner's own limit first: it is the one that lasts longer.
  if (!fits.own_fits) return { allowed: false, reason: input.own?.refusal ?? budgetRefusalMessage(), reservation: null };
  if (!fits.site_fits || !fits.free_fits) {
    const share = fits.site_fits ? SITE_FREE_SHARE : 1;
    console.error(JSON.stringify({ event: "cost_budget.site_daily_reached", limitUsd: SITE_DAILY_BUDGET_USD, share }));
    const reason = fits.site_fits ? siteFreeShareRefusalMessage() : siteBudgetRefusalMessage();
    return { allowed: false, reason, reservation: null, siteLimit: true };
  }
  return { allowed: true, reservation: { key } };
}

// The error class and code only: a query error message carries the SQL parameters.
function logReservationError(event: string, error: unknown): void {
  console.error(JSON.stringify({ event, ...describeErrorForLog(error) }));
}

// Like checkTokenBudget, it lets the request through when the database cannot be used, so an outage
// does not stop the chat.
async function reserveUnlessDown(getInput: () => Promise<Parameters<typeof reserve>[0]>): Promise<BudgetReservationResult> {
  try {
    return await reserve(await getInput());
  } catch (error) {
    logReservationError("cost_budget.reserve_failed", error);
    return { allowed: true, reservation: null, unverified: true };
  }
}

/**
 * Called before each model call, next to checkTokenBudget. `userId` is null for a guest, who has no
 * budget of their own. `mode` is the one that answers: it matters during a trial only.
 */
export async function reserveDollarBudget(
  userId: string | null,
  tier: UserTier,
  estimatedCostUsd: number,
  mode: ChatMode = "fast",
): Promise<BudgetReservationResult> {
  return reserveUnlessDown(async () => {
    if (userId === null) return { owner: "guest", own: null, free: true, estimatedCostUsd };
    const { plan, spend } = await resolveAccountBudget(userId, tier);
    // Two messages at once can both pass hasTrialBudgetFor: the next one goes on in Fast mode.
    const refusal = plan === "trial" && mode !== "fast" ? TRIAL_PRO_USED_TEXT : undefined;
    // An account named in the server's settings is paid for siteFreeDailySpendQuery, even when its
    // tier was read without its e-mail (Autopilot).
    const free = tier === "free" && !(await isListedAsPaid(userId));
    return { owner: `user:${userId}`, own: { spend, limitUsd: getCallLimitUsd(plan, mode), refusal }, free, estimatedCostUsd };
  });
}

/**
 * False when the account is on its trial and the trial's own line has no room for this call in Think
 * or Pro mode: the message is then answered in Fast mode. Read-only; reserveDollarBudget decides.
 */
export async function hasTrialBudgetFor(mode: ChatMode, userId: string, tier: UserTier, estimatedCostUsd: number): Promise<boolean> {
  if (mode === "fast" || tier !== "pro") return true;
  try {
    const { plan, spend } = await resolveAccountBudget(userId, tier);
    if (plan !== "trial") return true;
    const fits = fitsSql(spend, ownerPrefix(`user:${userId}`), toMicros(estimatedCostUsd), getCallLimitUsd(plan, mode));
    const { rows } = await db.execute(sql`SELECT ${fits} AS fits`);
    return (rows[0] as { fits: boolean }).fits;
  } catch (error) {
    logReservationError("cost_budget.read_failed", error);
    return true;
  }
}

/** Like reserveDollarBudget, for the CLI and its own budget. */
export async function reserveCliDollarBudget(estimatedCostUsd: number): Promise<BudgetReservationResult> {
  return reserveUnlessDown(async () => ({
    owner: "cli",
    own: { spend: cliMonthlySpendQuery(), limitUsd: CLI_MONTHLY_BUDGET_USD },
    free: false,
    estimatedCostUsd,
  }));
}

/** Safe to call twice, and never throws: a reservation that cannot be deleted ends by itself. */
export async function releaseBudget(reservation: BudgetReservation | null | undefined): Promise<void> {
  if (!reservation) return;
  try {
    await db.delete(counters).where(eq(counters.key, reservation.key));
  } catch (error) {
    logReservationError("cost_budget.release_failed", error);
  }
}
