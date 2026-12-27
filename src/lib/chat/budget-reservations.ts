import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitCounters } from "@/db/schema";
import { describeErrorForLog } from "@/lib/autopilot/errors";
import {
  CLI_MONTHLY_BUDGET_USD,
  budgetRefusalMessage,
  cliMonthlySpendQuery,
  getMonthlyBudgetUsd,
  monthlySpendQuery,
  resolveBudgetPlan,
} from "@/lib/chat/cost-budgets";
import type { ChatMode } from "@/lib/chat/model-selection";
import type { UserTier } from "@/lib/chat/token-budgets";
import { estimateTextCostUsd } from "@/lib/observability/model-prices";

/**
 * Reservations on the monthly dollar budget (cost-budgets.ts).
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

/** Draft, critic and rewrite: the passes every two-pass build runs. */
export const BUILDER_CALLS = 3;

/** What a request is expected to cost, at the price of the model that will answer it. */
export function estimateCallCostUsd(input: {
  provider: string;
  model: string;
  mode: ChatMode;
  inputTokens: number;
  calls?: number;
}): number {
  const perCall = estimateTextCostUsd({
    provider: input.provider,
    model: input.model,
    inputTokens: input.inputTokens,
    outputTokens: EXPECTED_OUTPUT_TOKENS[input.mode],
  });
  return perCall * (input.calls ?? 1);
}

const counters = rateLimitCounters;

/**
 * Two statements for one transaction. The lock makes simultaneous reservations of one owner wait
 * for each other; the insert then reads the spend and the reservations as the previous one left
 * them. It must be a separate statement: a statement reads the data as it was when it started.
 */
export function reserveBudgetQueries(input: {
  owner: string;
  key: string;
  spend: { getSQL(): SQL };
  estimatedCostUsd: number;
  limitUsd: number;
}): [SQL, SQL] {
  const prefix = ownerPrefix(input.owner);
  const micros = Math.ceil(Math.max(0, input.estimatedCostUsd) * 1_000_000);
  const held = sql`(SELECT COALESCE(SUM(${counters.count}), 0) FROM ${counters} WHERE starts_with(${counters.key}, ${prefix}) AND ${counters.resetAt} > now())`;
  return [
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${prefix}, 0))`,
    sql`INSERT INTO ${counters} ("key", "count", "resetAt") SELECT ${input.key}::text, ${micros}::integer, now() + ${RESERVATION_TTL_MS}::integer * interval '1 millisecond' WHERE (${input.spend.getSQL()})::float8 + (${held} + ${micros}::integer)::float8 / 1000000 <= ${input.limitUsd}::float8 RETURNING "key"`,
  ];
}

function ownerPrefix(owner: string): string {
  return `budget:${owner}:`;
}

async function reserve(input: {
  owner: string;
  spend: { getSQL(): SQL };
  estimatedCostUsd: number;
  limitUsd: number;
}): Promise<BudgetReservation | null> {
  const key = `${ownerPrefix(input.owner)}${crypto.randomUUID()}`;
  const [lock, insert] = reserveBudgetQueries({ ...input, key });
  const [, inserted] = await db.batch([db.execute(lock), db.execute(insert)]);
  return inserted.rows.length > 0 ? { key } : null;
}

// The error class and code only: a query error message carries the SQL parameters.
function logReservationError(event: string, error: unknown): void {
  console.error(JSON.stringify({ event, ...describeErrorForLog(error) }));
}

/**
 * Called before each model call of a signed-in user, next to checkTokenBudget. Like it, it lets
 * the request through when the database cannot be used, so an outage does not stop the chat.
 */
export async function reserveDollarBudget(
  userId: string,
  tier: UserTier,
  estimatedCostUsd: number,
): Promise<BudgetReservationResult> {
  try {
    const plan = await resolveBudgetPlan(userId, tier);
    const reservation = await reserve({
      owner: `user:${userId}`,
      spend: monthlySpendQuery(userId),
      estimatedCostUsd,
      limitUsd: getMonthlyBudgetUsd(plan),
    });
    return reservation
      ? { allowed: true, reservation }
      : { allowed: false, reason: budgetRefusalMessage(plan), reservation: null };
  } catch (error) {
    logReservationError("cost_budget.reserve_failed", error);
    return { allowed: true, reservation: null, unverified: true };
  }
}

/** Like reserveDollarBudget, for the CLI and its own budget. */
export async function reserveCliDollarBudget(estimatedCostUsd: number): Promise<BudgetReservationResult> {
  try {
    const reservation = await reserve({
      owner: "cli",
      spend: cliMonthlySpendQuery(),
      estimatedCostUsd,
      limitUsd: CLI_MONTHLY_BUDGET_USD,
    });
    return reservation
      ? { allowed: true, reservation }
      : { allowed: false, reason: budgetRefusalMessage("pro"), reservation: null };
  } catch (error) {
    logReservationError("cost_budget.reserve_failed", error);
    return { allowed: true, reservation: null, unverified: true };
  }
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
