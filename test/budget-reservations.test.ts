import { beforeEach, describe, expect, it, vi } from "vitest";

// The SQL is built by the real drizzle; only db.batch, insert and delete are replaced. That
// simultaneous reservations wait for each other can only be seen on a real Postgres.
const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  deleted: vi.fn(),
  insert: vi.fn(),
  entitlement: vi.fn(),
}));

vi.mock("@/lib/data/db-helpers", () => ({ getUserEntitlementByUserId: mocks.entitlement }));
vi.mock("@/db", async (importOriginal) => {
  const { db } = await importOriginal<typeof import("@/db")>();
  return {
    db: {
      select: db.select.bind(db),
      execute: (query: unknown) => query,
      batch: mocks.batch,
      insert: () => ({ values: mocks.insert }),
      delete: () => ({ where: mocks.deleted }),
    },
  };
});

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  EXPECTED_OUTPUT_TOKENS,
  estimateCallCostUsd,
  releaseBudget,
  reserveCliDollarBudget,
  reserveDollarBudget,
} from "@/lib/chat/budget-reservations";
import { CLI_MONTHLY_BUDGET_USD, CLI_ROUTE, MONTHLY_BUDGET_USD, SITE_DAILY_BUDGET_USD } from "@/lib/chat/cost-budgets";
import { recordModelUsage } from "@/lib/observability/metrics";

const compiled = () => (mocks.batch.mock.calls[0][0] as SQL[]).map((query) => new PgDialect().sqlToQuery(query));

/** What the database says of the two budgets: the owner's, and the day of the site. */
const answer = (own_fits: boolean, site_fits: boolean) =>
  mocks.batch.mockResolvedValue([{ rows: [{}] }, { rows: [{ own_fits, site_fits }] }]);

beforeEach(() => {
  vi.resetAllMocks();
  answer(true, true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("reserving the monthly budget", () => {
  it("locks all reservations first, then reserves only what fits with the spend and the other reservations", async () => {
    const result = await reserveDollarBudget("u1", "free", 0.0123456);
    expect(result).toEqual({ allowed: true, reservation: { key: expect.stringMatching(/^budget:user:u1:.+/) } });

    const [lock, insert] = compiled();
    expect(lock.sql).toContain("pg_advisory_xact_lock");
    expect(lock.params).toEqual(["budget:"]);
    expect(insert.sql).toContain('INSERT INTO "rate_limit_counter"');
    expect(insert.sql).toContain('SUM(COALESCE("estimatedCostUsd"');
    expect(insert.sql).toContain('"rate_limit_counter"."resetAt" > now()');
    // Rounded up to the next millionth of a dollar.
    expect(insert.params).toEqual(expect.arrayContaining(["u1", "budget:user:u1:", 12_346, MONTHLY_BUDGET_USD.free]));
  });

  it("refuses with the user's message when nothing was reserved", async () => {
    answer(false, true);
    expect(await reserveDollarBudget("u1", "free", 0.01)).toEqual({
      allowed: false,
      reason: "Monthly usage limit reached. It resets on the 1st of next month (UTC).",
      reservation: null,
    });
    expect(await reserveCliDollarBudget(0.01)).toEqual({
      allowed: false,
      reason: "Monthly usage limit reached. It resets on the 1st of next month (UTC).",
      reservation: null,
    });
  });

  it("lets the request through when the database cannot be used, like the token budget", async () => {
    mocks.batch.mockRejectedValue(new Error("db down"));
    expect(await reserveDollarBudget("u1", "free", 0.01)).toEqual({ allowed: true, reservation: null, unverified: true });
    expect(await reserveCliDollarBudget(0.01)).toEqual({ allowed: true, reservation: null, unverified: true });
  });

  it("reads the plan of a paid user only", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "team", status: "active" });
    await reserveDollarBudget("u1", "pro", 0.01);
    expect(compiled()[1].params).toContain(MONTHLY_BUDGET_USD.team);
    mocks.entitlement.mockClear();
    await reserveDollarBudget("u1", "free", 0.01);
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it("holds a trial to its own line", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 60_000) });
    await reserveDollarBudget("u1", "pro", 0.01);
    expect(compiled()[1].params).toContain(MONTHLY_BUDGET_USD.trial);
  });

  it("keeps the CLI on its own budget and spend", async () => {
    await reserveCliDollarBudget(0.01);
    const [lock, insert] = compiled();
    expect(lock.params).toEqual(["budget:"]);
    expect(insert.params).toEqual(expect.arrayContaining([CLI_ROUTE, CLI_MONTHLY_BUDGET_USD]));
  });
});

describe("the daily budget of the site", () => {
  const SITE_REASON = "Nirlo has reached its daily limit for all accounts. It starts again at midnight (UTC).";

  it("is 20 dollars, and applies to accounts, guests and the CLI", async () => {
    expect(SITE_DAILY_BUDGET_USD).toBe(20);
    answer(true, false);
    const refused = { allowed: false, reason: SITE_REASON, reservation: null, siteLimit: true };
    expect(await reserveDollarBudget("u1", "pro", 0.01)).toEqual(refused);
    expect(await reserveDollarBudget(null, "free", 0.01)).toEqual(refused);
    expect(await reserveCliDollarBudget(0.01)).toEqual(refused);
  });

  it("gives the owner's own limit as the reason when both are reached", async () => {
    answer(false, false);
    const result = await reserveDollarBudget("u1", "free", 0.01);
    expect(result.reason).toMatch(/^Monthly usage limit reached/);
    expect(result.siteLimit).toBeUndefined();
  });

  it("holds a guest to it alone, without reading a plan", async () => {
    expect(await reserveDollarBudget(null, "free", 0.01)).toEqual({
      allowed: true,
      reservation: { key: expect.stringMatching(/^budget:guest:.+/) },
    });
    expect(compiled()[1].params).toContain(SITE_DAILY_BUDGET_USD);
    expect(compiled()[1].params).not.toContain(MONTHLY_BUDGET_USD.free);
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });
});

describe("expected cost of a call", () => {
  it("counts the prompt and an answer at the model's own price, for each call", () => {
    const call = { provider: "google", model: "gemini-3.8-flash", mode: "advanced" as const, inputTokens: 10_000 };
    const one = (10_000 * 1.5 + EXPECTED_OUTPUT_TOKENS.advanced * 7.5) / 1_000_000;
    expect(estimateCallCostUsd(call)).toBeCloseTo(one);
    expect(estimateCallCostUsd({ ...call, calls: 3 })).toBeCloseTo(one * 3);
    expect(estimateCallCostUsd({ ...call, provider: "apex" })).toBe(0);
  });
});

describe("releasing a reservation", () => {
  const usage = { userId: "u1", route: "/api/chat", feature: "chat" as const, provider: "google", model: "m", reservation: { key: "k" } };

  it("happens once the real cost is saved", async () => {
    mocks.insert.mockResolvedValue(undefined);
    await recordModelUsage(usage);
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
    expect(mocks.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.deleted.mock.invocationCallOrder[0]);
  });

  it("does not happen when the cost could not be saved", async () => {
    mocks.insert.mockRejectedValue(new Error("db down"));
    await recordModelUsage(usage);
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it("does nothing without one, and never throws", async () => {
    await releaseBudget(null);
    expect(mocks.deleted).not.toHaveBeenCalled();
    mocks.deleted.mockRejectedValue(new Error("db down"));
    await expect(releaseBudget({ key: "k" })).resolves.toBeUndefined();
  });
});
