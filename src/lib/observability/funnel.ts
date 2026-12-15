/**
 * Funnel report: signups, trials, paying users and trial-to-paid conversion, from the tables
 * that already exist (`user`, `user_entitlement`). Counts only: no e-mail, name or id leaves
 * this module.
 *
 * Definitions (see ROADMAP.md, Goal):
 * - paying user: entitlement plan `pro` or `team` with status `active`. A trial does not count,
 *   and neither do PAID_USER_EMAILS / PAID_USER_IDS (they never write an entitlement row).
 * - trial started: `trialStartedAt` is set (the trial starts on the first signed-in request).
 * - active trial: plan `trial`, status `active`, `trialEndsAt` still in the future. Expiry is
 *   written lazily on the user's next request, so the end date is what counts here.
 * - converted: a trial was started and the user really paid: the row is a paid plan (`pro` or
 *   `team`) and either its status is `active` or an invoice was paid (`stripeInvoiceId` set,
 *   written by `invoice.paid`). The checkout webhook writes `paidStartsAt` and status
 *   `past_due` even for an incomplete subscription, so `paidStartsAt` alone is not proof of
 *   payment. The Stripe webhook does not touch the trial dates, so a user who pays on day 3 of
 *   a 7-day trial still has a future `trialEndsAt`.
 * - decided trial: its end date has passed, or the user converted (during or after it). The
 *   conversion rate is converted / decided, so every converted trial is in the denominator.
 *   `paidStartsAt` is the start of the current billing period, so it cannot date a first
 *   payment; the report does not count "new paying users per week" for that reason.
 */

import { db } from "@/db";
import { userEntitlements, users } from "@/db/schema";

export const PAYING_USERS_GOAL = { target: 10, deadline: "2027-01-31" } as const;

export type FunnelUserRow = { createdAt: Date | null };

export type FunnelEntitlementRow = {
  plan: "free" | "trial" | "pro" | "team";
  status: "active" | "expired" | "canceled" | "past_due";
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  paidStartsAt: Date | null;
  stripeInvoiceId: string | null;
};

export type FunnelWindow = { days: number; signups: number; trialsStarted: number };

export type FunnelReport = {
  generatedAt: string;
  windows: FunnelWindow[];
  totals: {
    users: number;
    trialsStarted: number;
    activeTrials: number;
    /** Trials whose end date has passed or whose user paid. */
    trialsDecided: number;
    convertedFromTrial: number;
    /** convertedFromTrial / trialsDecided, 0..1, null while no trial is decided. */
    trialToPaidRate: number | null;
    paying: { pro: number; team: number; total: number };
    pastDue: number;
    canceled: number;
  };
  goal: { target: number; deadline: string; paying: number; remaining: number };
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const FUNNEL_WINDOWS_DAYS = [7, 30] as const;

function since(date: Date | null, from: number): boolean {
  return date !== null && date.getTime() >= from;
}

export function summarizeFunnel(
  input: { users: FunnelUserRow[]; entitlements: FunnelEntitlementRow[] },
  now: Date,
): FunnelReport {
  const nowMs = now.getTime();
  const trials = input.entitlements.filter((row) => row.trialStartedAt !== null);

  const windows = FUNNEL_WINDOWS_DAYS.map((days) => {
    const from = nowMs - days * DAY_MS;
    return {
      days,
      signups: input.users.filter((row) => since(row.createdAt, from)).length,
      trialsStarted: trials.filter((row) => since(row.trialStartedAt, from)).length,
    };
  });

  const activeTrials = input.entitlements.filter(
    (row) =>
      row.plan === "trial" && row.status === "active" && row.trialEndsAt !== null && row.trialEndsAt.getTime() > nowMs,
  ).length;

  const hasPaid = (row: FunnelEntitlementRow) =>
    (row.plan === "pro" || row.plan === "team") && (row.status === "active" || row.stripeInvoiceId !== null);
  const converted = trials.filter(hasPaid);
  const trialsDecided = trials.filter(
    (row) => hasPaid(row) || (row.trialEndsAt !== null && row.trialEndsAt.getTime() <= nowMs),
  );
  const convertedFromTrial = converted.length;

  const isPaying = (row: FunnelEntitlementRow) =>
    (row.plan === "pro" || row.plan === "team") && row.status === "active";
  const pro = input.entitlements.filter((row) => isPaying(row) && row.plan === "pro").length;
  const team = input.entitlements.filter((row) => isPaying(row) && row.plan === "team").length;
  const paying = pro + team;

  return {
    generatedAt: now.toISOString(),
    windows,
    totals: {
      users: input.users.length,
      trialsStarted: trials.length,
      activeTrials,
      trialsDecided: trialsDecided.length,
      convertedFromTrial,
      trialToPaidRate: trialsDecided.length > 0 ? convertedFromTrial / trialsDecided.length : null,
      paying: { pro, team, total: paying },
      pastDue: input.entitlements.filter((row) => row.status === "past_due").length,
      canceled: input.entitlements.filter((row) => row.status === "canceled").length,
    },
    goal: {
      target: PAYING_USERS_GOAL.target,
      deadline: PAYING_USERS_GOAL.deadline,
      paying,
      remaining: Math.max(0, PAYING_USERS_GOAL.target - paying),
    },
  };
}

/**
 * Reads only the columns the report needs: dates and plan fields, never e-mails. The Stripe
 * invoice id is read only to tell whether a payment went through; it never leaves this function.
 */
export async function loadFunnelReport(now = new Date()): Promise<FunnelReport> {
  const [userRows, entitlementRows] = await Promise.all([
    db.select({ createdAt: users.createdAt }).from(users),
    db
      .select({
        plan: userEntitlements.plan,
        status: userEntitlements.status,
        trialStartedAt: userEntitlements.trialStartedAt,
        trialEndsAt: userEntitlements.trialEndsAt,
        paidStartsAt: userEntitlements.paidStartsAt,
        stripeInvoiceId: userEntitlements.stripeInvoiceId,
      })
      .from(userEntitlements),
  ]);
  return summarizeFunnel({ users: userRows, entitlements: entitlementRows }, now);
}
