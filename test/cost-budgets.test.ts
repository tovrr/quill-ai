import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ total: 0 as number | Error, insert: vi.fn() }));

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

import {
  MONTHLY_BUDGET_USD,
  checkDollarBudget,
  crossesAlertThreshold,
  describeDollarBudget,
  evaluateDollarBudget,
  reportBudgetAlertIfCrossed,
  startOfUtcMonth,
} from "@/lib/chat/cost-budgets";
import {
  UNPRICED_TEXT_PRICE,
  estimateImageCostUsd,
  estimateTextCostUsd,
  resolveTextPrice,
} from "@/lib/observability/model-prices";
import { recordModelUsage } from "@/lib/observability/metrics";

afterEach(() => {
  mocks.total = 0;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mocks.insert.mockReset();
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
    for (const known of ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-pro"]) {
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
  it("refuses a request once the monthly budget is spent, with a clear message", () => {
    const pro = evaluateDollarBudget({ tier: "pro", spentUsd: MONTHLY_BUDGET_USD.pro, estimatedCostUsd: 0.01 });
    expect(pro.allowed).toBe(false);
    expect(pro.reason).toBe(
      `Monthly spending limit reached ($${MONTHLY_BUDGET_USD.pro.toFixed(2)} of $${MONTHLY_BUDGET_USD.pro.toFixed(2)}). It resets on the 1st of next month (UTC).`,
    );
    const free = evaluateDollarBudget({ tier: "free", spentUsd: 0.995, estimatedCostUsd: 0.01 });
    expect(free.allowed).toBe(false);
    expect(free.reason).toContain("Upgrade to Pro");
  });

  it("allows a request that fits in what is left", () => {
    expect(evaluateDollarBudget({ tier: "free", spentUsd: 0.5, estimatedCostUsd: 0.01 }).allowed).toBe(true);
  });

  it("checks the month's spend read from the database", async () => {
    mocks.total = 20;
    const check = await checkDollarBudget("u1", "pro", 0.001);
    expect(check).toMatchObject({ allowed: false, spentUsd: 20, limitUsd: MONTHLY_BUDGET_USD.pro });
  });

  it("lets the request through when the database cannot be read, like the token budget", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.total = new Error("db down");
    expect((await checkDollarBudget("u1", "free", 0.01)).allowed).toBe(true);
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
