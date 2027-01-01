import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reserved: true,
  rows: [] as unknown[],
  wheres: [] as unknown[],
  fail: null as Error | null,
  streamText: vi.fn(),
  recordModelUsage: vi.fn(),
}));

// Records each WHERE clause so the test can compile it and check the columns it reads.
vi.mock("@/db", () => ({
  db: {
    // A budget reservation (budget-reservations.ts): the lock, then the insert.
    execute: (query: unknown) => query,
    batch: async () => [{ rows: [{}] }, { rows: [{ own_fits: mocks.reserved, site_fits: true, free_fits: true }] }],
    select: () => ({
      from: () => ({
        // Awaited as a query, or put inside another one (getSQL).
        where: (clause: SQL) => {
          mocks.wheres.push(clause);
          const rows = mocks.fail ? Promise.reject(mocks.fail) : Promise.resolve([mocks.rows.shift() ?? { total: 0 }]);
          return Object.assign(rows, { getSQL: () => clause });
        },
      }),
    }),
  },
}));
vi.mock("@/lib/data/db-helpers", () => ({ getUserEntitlementByUserId: vi.fn(async () => null) }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));

import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { TOKEN_BUDGETS, checkTokenBudget } from "@/lib/chat/token-budgets";
import { CLI_ROUTE, cliMonthlySpendQuery, startOfUtcDay } from "@/lib/chat/cost-budgets";

const dialect = new PgDialect();
const compile = (clause: unknown) => dialect.sqlToQuery(clause as SQL);

beforeEach(() => {
  mocks.reserved = true;
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.rows = [];
  mocks.wheres = [];
  mocks.fail = null;
});

describe("token budgets", () => {
  it("keeps the limits Omer chose on 18/12", () => {
    expect(TOKEN_BUDGETS).toEqual({
      free: { daily: 1_000_000, monthly: 10_000_000 },
      pro: { daily: 5_000_000, monthly: 60_000_000 },
    });
  });

  it("reads the usage table by its schema columns, since the start of the UTC day and month", async () => {
    await checkTokenBudget("user-1", "free", 1_000);
    expect(mocks.wheres).toHaveLength(2);
    for (const clause of mocks.wheres) {
      const { sql, params } = compile(clause);
      expect(sql).toContain('"model_usage_event"."userId"');
      expect(sql).toContain('"model_usage_event"."createdAt"');
      expect(sql).not.toContain("user_id");
      expect(params[0]).toBe("user-1");
    }
  });

  it("refuses a request that would go over the daily limit", async () => {
    mocks.rows = [{ total: TOKEN_BUDGETS.free.daily - 500 }];
    const check = await checkTokenBudget("user-1", "free", 1_000);
    expect(check.allowed).toBe(false);
    expect(check.reason).toMatch(/^Daily token limit reached \(.+\)\. Try again tomorrow\.$/);
  });

  it("refuses a request that would go over the monthly limit", async () => {
    mocks.rows = [{ total: 0 }, { total: TOKEN_BUDGETS.pro.monthly }];
    const check = await checkTokenBudget("user-1", "pro", 1_000);
    expect(check.allowed).toBe(false);
    expect(check.reason).toMatch(/^Monthly token limit reached/);
  });

  it("lets the request through when the database cannot be read, and says it was not checked", async () => {
    mocks.fail = new Error("down");
    expect(await checkTokenBudget("user-1", "free", 1_000)).toMatchObject({ allowed: true, unverified: true });
    mocks.fail = null;
    expect(await checkTokenBudget("user-1", "free", 1_000)).not.toHaveProperty("unverified");
  });
});

describe("startOfUtcDay", () => {
  it("is midnight UTC of the same day", () => {
    expect(startOfUtcDay(new Date("2026-12-18T23:59:00Z")).toISOString()).toBe("2026-12-18T00:00:00.000Z");
  });
});

describe("CLI monthly budget", () => {
  it("counts only the CLI's own rows, saved without a user", async () => {
    await cliMonthlySpendQuery();
    const { sql, params } = compile(mocks.wheres[0]);
    expect(sql).toContain('"model_usage_event"."route"');
    expect(sql).toContain('"model_usage_event"."userId" is null');
    expect(params).toContain(CLI_ROUTE);
  });
});

describe("/api/cli/chat", () => {
  async function callCli() {
    vi.stubEnv("QUILL_CLI_KEY", "test-key");
    vi.resetModules();
    const { POST } = await import("@/app/api/cli/chat/route");
    const req = new Request("http://localhost/api/cli/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-key" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
    });
    return POST(req as any);
  }

  it("answers 429 without calling the model when the CLI budget is spent", async () => {
    mocks.reserved = false;
    const res = await callCli();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Monthly usage limit reached. It resets on the 1st of next month (UTC)." });
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("records the call's usage under the CLI route, without a user", async () => {
    const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
    mocks.streamText.mockReturnValue({
      textStream: (async function* () {
        yield "hi";
      })(),
      usage: Promise.resolve(usage),
    });
    const res = await callCli();
    expect(res.status).toBe(200);
    await res.text();
    expect(mocks.recordModelUsage).toHaveBeenCalledWith({
      route: CLI_ROUTE,
      feature: "chat",
      mode: "fast",
      provider: "google",
      model: "fake-model",
      usage,
      reservation: { key: expect.stringMatching(/^budget:cli:/) },
    });
  });
});
