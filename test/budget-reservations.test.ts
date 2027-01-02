import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The SQL is built by the real drizzle; only db.batch, insert and delete are replaced. That
// simultaneous reservations wait for each other can only be seen on a real Postgres.
const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  deleted: vi.fn(),
  insert: vi.fn(),
  entitlement: vi.fn(),
  confirmedEmail: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("@/lib/data/db-helpers", () => ({
  getUserEntitlementByUserId: mocks.entitlement,
  getConfirmedEmailByUserId: mocks.confirmedEmail,
}));
vi.mock("@/db", async (importOriginal) => {
  const { db } = await importOriginal<typeof import("@/db")>();
  return {
    db: {
      select: db.select.bind(db),
      execute: (query: unknown) => mocks.execute(query) ?? query,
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
  MAX_ANSWER_TOKENS,
  estimateCallCostUsd,
  hasTrialBudgetFor,
  releaseBudget,
  reserveCliDollarBudget,
  reserveDollarBudget,
} from "@/lib/chat/budget-reservations";
import { CLI_MONTHLY_BUDGET_USD, CLI_ROUTE, MONTHLY_BUDGET_USD, SITE_DAILY_BUDGET_USD, SITE_FREE_SHARE } from "@/lib/chat/cost-budgets";
import { recordModelUsage } from "@/lib/observability/metrics";

/** A statement with its parameters written in place. */
const written = (query: SQL) => {
  const { sql, params } = new PgDialect().sqlToQuery(query);
  return sql.replace(/\$(\d+)/g, (_, n) => JSON.stringify(params[Number(n) - 1]));
};
const compiled = () => (mocks.batch.mock.calls[0][0] as SQL[]).map((query) => new PgDialect().sqlToQuery(query));

/** What the database says of the budgets: the owner's, the day of the site, and its part for guests and Free accounts. */
const answer = (own_fits: boolean, site_fits: boolean, free_fits = true) =>
  mocks.batch.mockResolvedValue([{ rows: [{}] }, { rows: [{ own_fits, site_fits, free_fits }] }]);

beforeEach(() => {
  vi.resetAllMocks();
  answer(true, true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("reserving the monthly budget", () => {
  it("locks all reservations first, then reserves only what fits with the spend and the other reservations", async () => {
    const result = await reserveDollarBudget("u1", "free", 0.0123456);
    expect(result).toEqual({ allowed: true, reservation: { key: expect.stringMatching(/^budget:user:u1:.+:free$/) } });

    const [lock, insert] = compiled();
    expect(lock.sql).toContain("pg_advisory_xact_lock");
    expect(lock.params).toEqual(["budget:"]);
    expect(insert.sql).toContain('INSERT INTO "rate_limit_counter"');
    expect(insert.sql).toContain('SUM(COALESCE("model_usage_event"."estimatedCostUsd"');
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

  it("holds each plan to its own line", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "team", status: "active" });
    await reserveDollarBudget("u1", "pro", 0.01);
    expect(compiled()[1].params).toContain(MONTHLY_BUDGET_USD.team);
  });

  it("holds Think and Pro to the trial's own line, and lets the rest use the Free plan's", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 60_000) });
    await reserveDollarBudget("u1", "pro", 0.01);
    expect(compiled()[1].params).toContain(MONTHLY_BUDGET_USD.trial + MONTHLY_BUDGET_USD.free);

    mocks.batch.mockClear();
    answer(false, true);
    const refused = await reserveDollarBudget("u1", "pro", 0.01, "advanced");
    expect(compiled()[1].params).toContain(MONTHLY_BUDGET_USD.trial);
    expect(refused.reason).toBe("The Pro usage of your trial is used up for this month. Nirlo continues in Fast mode.");
  });

  it("leaves the trial's own line out of the Free plan's count, once the trial ended", async () => {
    await reserveDollarBudget("u1", "free", 0.01);
    expect(compiled()[1].sql).not.toContain("LEAST");
    mocks.batch.mockClear();
    const trialEndsAt = new Date(Date.now() - 60_000);
    mocks.entitlement.mockResolvedValue({ plan: "free", status: "expired", trialEndsAt });
    await reserveDollarBudget("u1", "free", 0.01);
    const insert = written((mocks.batch.mock.calls[0][0] as SQL[])[1]);
    // What is left out: the cost of the calls made before the trial ended, up to the trial's own line.
    expect(insert).toContain(` - LEAST(${MONTHLY_BUDGET_USD.trial}::float8, COALESCE(SUM(COALESCE("model_usage_event"."estimatedCostUsd", `);
    expect(insert).toContain(`) FILTER (WHERE "model_usage_event"."createdAt" < "${trialEndsAt.toISOString()}"), 0))`);
    expect(insert).toContain(`::float8 / 1000000 <= ${MONTHLY_BUDGET_USD.free}::float8 AS own_fits`);
  });

  it("keeps the CLI on its own budget and spend", async () => {
    await reserveCliDollarBudget(0.01);
    const [lock, insert] = compiled();
    expect(lock.params).toEqual(["budget:"]);
    expect(insert.params).toEqual(expect.arrayContaining([CLI_ROUTE, CLI_MONTHLY_BUDGET_USD]));
  });
});

describe("room for Think and Pro during a trial", () => {
  const trial = { plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 60_000) };

  it("is asked for a trial only", async () => {
    mocks.execute.mockResolvedValue({ rows: [{ fits: false }] });
    expect(await hasTrialBudgetFor("fast", "u1", "pro", 1)).toBe(true);
    expect(await hasTrialBudgetFor("advanced", "u1", "free", 1)).toBe(true);
    mocks.entitlement.mockResolvedValue({ plan: "pro", status: "active" });
    expect(await hasTrialBudgetFor("advanced", "u1", "pro", 1)).toBe(true);
    expect(mocks.execute).not.toHaveBeenCalled();
    mocks.entitlement.mockResolvedValue(trial);
    expect(await hasTrialBudgetFor("advanced", "u1", "pro", 1)).toBe(false);
  });

  it("compares the month's spend, the account's reservations and this call with the trial's own line", async () => {
    mocks.entitlement.mockResolvedValue(trial);
    mocks.execute.mockResolvedValue({ rows: [{ fits: true }] });
    for (const mode of ["thinking", "advanced"] as const) {
      mocks.execute.mockClear();
      expect(await hasTrialBudgetFor(mode, "u1", "pro", 0.0123456)).toBe(true);
      const query = written(mocks.execute.mock.calls[0][0]);
      expect(query).toContain('"model_usage_event"."userId" = "u1"');
      expect(query).toContain('starts_with("rate_limit_counter"."key", "budget:user:u1:") AND right("rate_limit_counter"."key", 0::integer) = ""');
      expect(query).toContain('"rate_limit_counter"."resetAt" > now()');
      expect(query).toContain(`+ 12346::integer)::float8 / 1000000 <= ${MONTHLY_BUDGET_USD.trial}::float8 AS fits`);
      expect(query).not.toContain("LEAST");
    }
  });

  it("keeps the mode when it cannot be read", async () => {
    mocks.entitlement.mockResolvedValue(trial);
    mocks.execute.mockRejectedValue(new Error("db down"));
    expect(await hasTrialBudgetFor("advanced", "u1", "pro", 1)).toBe(true);
  });
});

describe("the daily budget of the site", () => {
  const SITE_REASON = "Nirlo has reached its daily limit for all accounts. It starts again at midnight (UTC).";

  beforeEach(() => {
    vi.stubEnv("PAID_USER_IDS", "");
    vi.stubEnv("PAID_USER_EMAILS", "");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  /** The condition of one budget in the compiled statement, its parameters written in place. */
  async function conditions(...call: Parameters<typeof reserveDollarBudget>) {
    vi.useFakeTimers({ now: new Date("2027-01-15T18:00:00Z"), toFake: ["Date"] });
    await reserveDollarBudget(...call);
    const text = written((mocks.batch.mock.calls[0][0] as SQL[])[1]);
    const [, own, site, free, where] = /SELECT (.*) AS own_fits, (.*) AS site_fits, (.*) AS free_fits\).* FROM budget WHERE (.*?)\)/.exec(text)!;
    return { own, site, free, where };
  }
  const DAY = "2027-01-15T00:00:00.000Z";
  const HELD_BY_ALL = 'starts_with("rate_limit_counter"."key", "budget:") AND right("rate_limit_counter"."key", 0::integer) = ""';
  const HELD_BY_FREE = 'starts_with("rate_limit_counter"."key", "budget:") AND right("rate_limit_counter"."key", 5::integer) = ":free"';

  it("counts the spend of everyone since midnight UTC and every reservation", async () => {
    const { own, site, where } = await conditions("u1", "pro", 0.01);
    expect(own).toContain("2027-01-01T00:00:00.000Z");
    expect(site).toContain(`where "model_usage_event"."createdAt" >= "${DAY}")`);
    expect(site).not.toContain("userId");
    expect(site).toContain(HELD_BY_ALL);
    expect(site).toMatch(new RegExp(`<= ${SITE_DAILY_BUDGET_USD}::float8$`));
    expect(where).toBe("own_fits AND site_fits AND free_fits");
  });

  it("keeps a part for the other accounts: guests and Free accounts share the rest", async () => {
    expect(SITE_FREE_SHARE).toBeGreaterThan(0);
    expect(SITE_FREE_SHARE).toBeLessThan(1);
    expect((await conditions("u1", "pro", 0.01)).free).toBe("true");

    for (const who of ["u1", null]) {
      mocks.batch.mockClear();
      const { free } = await conditions(who, "free", 0.01);
      expect(free).toContain(`"model_usage_event"."createdAt" >= "${DAY}"`);
      expect(free).toContain(HELD_BY_FREE);
      expect(free.endsWith(`<= ${SITE_DAILY_BUDGET_USD * SITE_FREE_SHARE}::float8`)).toBe(true);
      // Not the spend of the CLI, of a paid plan or of a running trial.
      expect(free).toContain(`NOT (("model_usage_event"."route" = "${CLI_ROUTE}" and "model_usage_event"."userId" is null))`);
      expect(free).toContain('"user_entitlement"."userId" = "model_usage_event"."userId"');
      expect(free).toContain('"user_entitlement"."status" = "active" and ("user_entitlement"."plan" in ("pro", "team") or');
      expect(free).toContain('"user_entitlement"."trialEndsAt" > "2027-01-15T18:00:00.000Z"');
    }
  });

  it("counts an account named in the server's settings as paid, its address only once confirmed", async () => {
    vi.stubEnv("PAID_USER_IDS", "Listed-Id");
    vi.stubEnv("PAID_USER_EMAILS", "Ana@Example.com");
    const { free } = await conditions(null, "free", 0.01);
    expect(free).toMatch(/NOT \(EXISTS \(select .*"user_entitlement".*\) OR EXISTS \(select .*"user".*\)\)/);
    expect(free).toContain(
      '"user"."id" = "model_usage_event"."userId" and (lower("user"."id") in ("listed-id") or ("user"."emailVerified" = true and lower("user"."email") in ("ana@example.com")))',
    );
  });

  it("does not hold such an account to the part of the Free ones, when its tier was read without its e-mail", async () => {
    vi.stubEnv("PAID_USER_IDS", "listed-id");
    vi.stubEnv("PAID_USER_EMAILS", "ana@example.com");
    mocks.confirmedEmail.mockImplementation(async (id) => (id === "u1" ? "Ana@Example.com" : null));
    for (const [id, listed] of [["u1", true], ["listed-id", true], ["u2", false]] as const) {
      mocks.batch.mockClear();
      expect((await conditions(id, "free", 0.01)).free === "true").toBe(listed);
      const { reservation } = await reserveDollarBudget(id, "free", 0.01);
      expect(reservation?.key.endsWith(":free")).toBe(!listed);
    }
  });

  it("tells a guest or a Free account that the others can go on", async () => {
    answer(true, true, false);
    const refused = {
      allowed: false,
      reason: "Nirlo has reached its daily limit for guests and free accounts. It starts again at midnight (UTC).",
      reservation: null,
      siteLimit: true,
    };
    expect(await reserveDollarBudget("u1", "free", 0.01)).toEqual(refused);
    expect(await reserveDollarBudget(null, "free", 0.01)).toEqual(refused);
  });

  it("applies to accounts, guests and the CLI", async () => {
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
      reservation: { key: expect.stringMatching(/^budget:guest:.+:free$/) },
    });
    expect(compiled()[1].params).toContain(SITE_DAILY_BUDGET_USD);
    expect(compiled()[1].params).not.toContain(MONTHLY_BUDGET_USD.free);
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });
});

describe("expected cost of a call", () => {
  it("counts the prompt and an answer at the model's own price, for each call", () => {
    const call = { provider: "google", model: "gemini-4-hydrogen", mode: "advanced" as const, inputTokens: 10_000 };
    const one = (10_000 * 1.5 + EXPECTED_OUTPUT_TOKENS.advanced * 7.5) / 1_000_000;
    expect(estimateCallCostUsd(call)).toBeCloseTo(one);
    expect(estimateCallCostUsd({ ...call, calls: 3 })).toBeCloseTo(one * 3);
    expect(estimateCallCostUsd({ ...call, provider: "apex" })).toBe(0);
  });

  it("adds a whole page to the answer, up to the longest answer a model writes", () => {
    const call = { provider: "google", model: "gemini-4-hydrogen", mode: "advanced" as const, inputTokens: 0 };
    const cost = (outputTokens: number) => (outputTokens * 7.5) / 1_000_000;
    expect(estimateCallCostUsd({ ...call, extraOutputTokens: 3_000 })).toBeCloseTo(cost(EXPECTED_OUTPUT_TOKENS.advanced + 3_000));
    expect(estimateCallCostUsd({ ...call, extraOutputTokens: 1_000_000 })).toBeCloseTo(cost(MAX_ANSWER_TOKENS));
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
