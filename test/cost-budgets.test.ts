import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ total: 0 as number | Error, insert: vi.fn(), entitlement: vi.fn(), email: vi.fn() }));

vi.mock("@/lib/data/db-helpers", () => ({
  getUserEntitlementByUserId: mocks.entitlement,
  getConfirmedEmailByUserId: mocks.email,
}));

// A minimal stand-in for the Drizzle query chains these modules use.
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => {
          if (mocks.total instanceof Error) throw mocks.total;
          return [{ total: mocks.total }];
        },
      }),
    }),
    insert: () => ({ values: mocks.insert }),
  },
}));

import { PgDialect } from "drizzle-orm/pg-core";
import {
  MONTHLY_BUDGET_USD,
  savedRowCostSql,
  crossesAlertThreshold,
  getCallLimitUsd,
  getDollarBudgetStatus,
  budgetRefusalMessage,
  describeDollarBudget,
  reportBudgetAlertIfCrossed,
  resolveBudgetPlan,
  startOfUtcMonth,
} from "@/lib/chat/cost-budgets";
import {
  UNPRICED_TEXT_PRICE,
  estimateImageCostUsd,
  estimateTextCostUsd,
  resolveTextPrice,
} from "@/lib/observability/model-prices";
import type { ChatMode } from "@/lib/chat/model-selection";
import { recordModelUsage } from "@/lib/observability/metrics";

afterEach(() => {
  mocks.total = 0;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mocks.insert.mockReset();
  mocks.entitlement.mockReset();
});

describe("model prices", () => {
  it("prices the Gemini models from the table", () => {
    expect(estimateTextCostUsd({ provider: "google", model: "gemini-2.5-flash", inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(2.8);
    expect(resolveTextPrice("google", "gemini-2.5-pro").source).toBe("table");
  });

  it("charges a model without a price at the highest price, never zero", () => {
    const { price, source } = resolveTextPrice("openrouter", "some-vendor/new-model");
    expect(source).toBe("unpriced");
    expect(price).toEqual(UNPRICED_TEXT_PRICE);
    const cost = estimateTextCostUsd({ provider: "google", model: "gemini-9-unknown", inputTokens: 1000, outputTokens: 1000 });
    expect(cost).toBeGreaterThan(0);
    for (const known of ["gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen", "gemini-helium", "gemini-2.5-pro"]) {
      expect(cost).toBeGreaterThanOrEqual(estimateTextCostUsd({ provider: "google", model: known, inputTokens: 1000, outputTokens: 1000 }));
    }
    expect(estimateImageCostUsd({ provider: "google", model: "unknown-image", imageCount: 2 })).toBeGreaterThan(0);
  });

  it("keeps free OpenRouter models and self-hosted providers at zero", () => {
    expect(estimateTextCostUsd({ provider: "openrouter", model: "google/gemma-3-27b-it:free", inputTokens: 5000, outputTokens: 5000 })).toBe(0);
    expect(estimateTextCostUsd({ provider: "apex", model: "apex:fast", inputTokens: 5000, outputTokens: 5000 })).toBe(0);
  });

  it("lets the existing price variables override the table", () => {
    vi.stubEnv("PRICE_GEMINI_25_FLASH_INPUT_PER_1M_USD", "1");
    vi.stubEnv("PRICE_GEMINI_25_FLASH_OUTPUT_PER_1M_USD", "2");
    expect(resolveTextPrice("google", "gemini-2.5-flash")).toEqual({
      price: { inputPerMillionUsd: 1, outputPerMillionUsd: 2 },
      source: "env",
    });
  });

  it("saves a cost for a model without a price instead of leaving it empty", async () => {
    await recordModelUsage({
      route: "/api/chat",
      feature: "chat",
      provider: "openrouter",
      model: "some-vendor/paid-model",
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
    });
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ estimatedCostUsd: UNPRICED_TEXT_PRICE.inputPerMillionUsd }));
  });
});

describe("dollar budget", () => {
  it("tells the user the limit is reached without an amount", () => {
    expect(budgetRefusalMessage()).toBe("Monthly usage limit reached. It resets on the 1st of next month (UTC).");
  });

  it("shows a Team member their usage against the Team line", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "team", status: "active" });
    mocks.total = MONTHLY_BUDGET_USD.team * 0.9;
    expect(await getDollarBudgetStatus("u1", "pro")).toMatchObject({ percent: 90, alert: true, exhausted: false });
  });

  it("gives a running trial its own line, and a paid Pro plan keeps Pro's", async () => {
    const day = 86_400_000;
    const plans = [
      [{ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + day) }, "trial"],
      // Access given by the server's settings: the old trial row stays.
      [{ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() - day) }, "pro"],
      [{ plan: "trial", status: "expired", trialEndsAt: new Date(Date.now() + day) }, "pro"],
      [{ plan: "pro", status: "active", trialEndsAt: new Date(Date.now() + day) }, "pro"],
      [undefined, "pro"],
    ] as const;
    for (const [entitlement, line] of plans) {
      mocks.entitlement.mockResolvedValue(entitlement);
      expect(await resolveBudgetPlan("u1", "pro")).toBe(line);
    }
    expect(MONTHLY_BUDGET_USD).toEqual({ free: 1, trial: 2, pro: 15, team: 15 });
  });

  it("keeps Pro's line for an account with access from the server's settings, even during its trial", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 60_000) });
    mocks.email.mockResolvedValue("Ana@example.com");

    vi.stubEnv("PAID_USER_IDS", "u1");
    expect(await resolveBudgetPlan("u1", "pro")).toBe("pro");
    expect(await resolveBudgetPlan("u2", "pro")).toBe("trial");
    expect(mocks.email).not.toHaveBeenCalled();

    vi.stubEnv("PAID_USER_IDS", "");
    vi.stubEnv("PAID_USER_EMAILS", "ana@example.com");
    expect(await resolveBudgetPlan("u1", "pro")).toBe("pro");
    vi.stubEnv("PAID_USER_EMAILS", "bob@example.com");
    expect(await resolveBudgetPlan("u1", "pro")).toBe("trial");
    vi.stubEnv("ALLOW_ALL_AUTH_MODES", "true");
    expect(await resolveBudgetPlan("u1", "pro")).toBe("trial");
  });

  it("shows a trial its usage against its own line", async () => {
    mocks.entitlement.mockResolvedValue({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 60_000) });
    // The trial's own line, then the Free plan's: three dollars in all.
    mocks.total = 1.5;
    expect(await getDollarBudgetStatus("u1", "pro")).toEqual({ spentUsd: 1.5, limitUsd: 3, percent: 50, alert: false, exhausted: false });
    mocks.total = 2;
    expect(await getDollarBudgetStatus("u1", "pro")).toMatchObject({ percent: 66, exhausted: false, trialProUsed: true });
    mocks.total = 3;
    expect(await getDollarBudgetStatus("u1", "pro")).toMatchObject({ percent: 100, exhausted: true });
  });

  it("stops Think and Pro at the trial's own line, and the rest one Free line later", () => {
    expect(["fast", "thinking", "advanced"].map((mode) => getCallLimitUsd("trial", mode as ChatMode))).toEqual([3, 2, 2]);
    for (const plan of ["free", "pro", "team"] as const) {
      expect(getCallLimitUsd(plan)).toBe(MONTHLY_BUDGET_USD[plan]);
      expect(getCallLimitUsd(plan, "advanced")).toBe(MONTHLY_BUDGET_USD[plan]);
    }
  });

  it("reports the 80 % alert for a Team member against the Team line", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    mocks.entitlement.mockResolvedValue({ plan: "team", status: "active" });
    mocks.total = MONTHLY_BUDGET_USD.team * 0.81;
    expect(await reportBudgetAlertIfCrossed("u1", "pro", MONTHLY_BUDGET_USD.team * 0.02)).toBe(true);
    expect(JSON.parse(String(info.mock.calls[0][0]))).toMatchObject({ tier: "team", limitUsd: MONTHLY_BUDGET_USD.team });
  });

  it("counts the month from the 1st, UTC", () => {
    expect(startOfUtcMonth(new Date("2026-12-18T23:59:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("shows the 80 % warning in the status", () => {
    expect(describeDollarBudget("pro", 11.99).alert).toBe(false);
    expect(describeDollarBudget("pro", 12)).toMatchObject({ alert: true, exhausted: false, percent: 80 });
    expect(describeDollarBudget("pro", 30)).toMatchObject({ exhausted: true, percent: 100 });
  });
});

describe("rows saved without a cost", () => {
  it("are priced from their provider and model, not all at the highest price", () => {
    const { sql, params } = new PgDialect().sqlToQuery(savedRowCostSql());
    // Self-hosted and free models: zero. Known models: their own price. Anything else: the highest.
    expect(params).toEqual(expect.arrayContaining(["apex", "hermes", "openrouter", "%:free"]));
    expect(params).toEqual(expect.arrayContaining(["google", "gemini-2.5-flash-lite", 0.1, 0.4]));
    expect(params).toEqual(expect.arrayContaining(["gemini-2.5-pro", 1.25, 10]));
    expect(params).toEqual(expect.arrayContaining([UNPRICED_TEXT_PRICE.inputPerMillionUsd, UNPRICED_TEXT_PRICE.outputPerMillionUsd]));
    expect(sql).toContain('"model_usage_event"."provider" in (');
    expect(sql.indexOf("in (")).toBeLessThan(sql.lastIndexOf("ELSE"));
  });

  it("follow the price variables when they are set", () => {
    vi.stubEnv("PRICE_OPENROUTER_INPUT_PER_1M_USD", "0.7");
    vi.stubEnv("PRICE_OPENROUTER_OUTPUT_PER_1M_USD", "0.9");
    const { params } = new PgDialect().sqlToQuery(savedRowCostSql());
    expect(params).toEqual(expect.arrayContaining([0.7, 0.9]));
  });
});

describe("80 % alert", () => {
  it("is reached only by the call that crosses the line", () => {
    expect(crossesAlertThreshold(7.9, 8.1, 10)).toBe(true);
    expect(crossesAlertThreshold(8.1, 8.5, 10)).toBe(false);
    expect(crossesAlertThreshold(5, 7.9, 10)).toBe(false);
  });

  it("is reported once over a month of calls", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const limit = MONTHLY_BUDGET_USD.pro;
    const perCall = limit / 20;
    let reported = 0;
    for (let call = 1; call <= 20; call++) {
      mocks.total = perCall * call;
      if (await reportBudgetAlertIfCrossed("u1", "pro", perCall)) reported++;
    }
    expect(reported).toBe(1);
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0][0]))).toMatchObject({ event: "cost_budget.alert", threshold: 0.8 });
  });
});
