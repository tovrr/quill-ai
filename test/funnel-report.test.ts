import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeFunnel, type FunnelEntitlementRow } from "@/lib/observability/funnel";

const loadFunnelReport = vi.fn();
vi.mock("@/lib/observability/funnel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/observability/funnel")>();
  return { ...actual, loadFunnelReport: (...args: unknown[]) => loadFunnelReport(...args) };
});

const NOW = new Date("2026-12-15T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

function ent(partial: Partial<FunnelEntitlementRow>): FunnelEntitlementRow {
  return {
    plan: "free",
    status: "active",
    trialStartedAt: null,
    trialEndsAt: null,
    ...partial,
  };
}

describe("summarizeFunnel", () => {
  it("counts signups and trials per window", () => {
    const report = summarizeFunnel(
      {
        users: [{ createdAt: daysAgo(1) }, { createdAt: daysAgo(10) }, { createdAt: daysAgo(40) }, { createdAt: null }],
        entitlements: [
          ent({ plan: "trial", trialStartedAt: daysAgo(2), trialEndsAt: daysAhead(5) }),
          ent({ plan: "free", status: "expired", trialStartedAt: daysAgo(20), trialEndsAt: daysAgo(13) }),
        ],
      },
      NOW,
    );
    expect(report.windows).toEqual([
      { days: 7, signups: 1, trialsStarted: 1 },
      { days: 30, signups: 2, trialsStarted: 2 },
    ]);
    expect(report.totals.users).toBe(4);
    expect(report.totals.trialsStarted).toBe(2);
    expect(report.totals.activeTrials).toBe(1);
    expect(report.totals.trialsDecided).toBe(1);
  });

  it("does not count a trial whose end date passed but expiry was not written yet", () => {
    const report = summarizeFunnel(
      { users: [], entitlements: [ent({ plan: "trial", trialStartedAt: daysAgo(9), trialEndsAt: daysAgo(2) })] },
      NOW,
    );
    expect(report.totals.activeTrials).toBe(0);
    expect(report.totals.trialsDecided).toBe(1);
  });

  it("counts only active Pro and Team as paying, never a trial", () => {
    const report = summarizeFunnel(
      {
        users: [],
        entitlements: [
          ent({ plan: "pro", status: "active" }),
          ent({ plan: "team", status: "active" }),
          ent({ plan: "pro", status: "past_due" }),
          ent({ plan: "pro", status: "canceled" }),
          ent({ plan: "trial", status: "active", trialStartedAt: daysAgo(1), trialEndsAt: daysAhead(6) }),
        ],
      },
      NOW,
    );
    expect(report.totals.paying).toEqual({ pro: 1, team: 1, total: 2 });
    expect(report.totals.pastDue).toBe(1);
    expect(report.totals.canceled).toBe(1);
    expect(report.goal).toEqual({ target: 10, deadline: "2027-01-31", paying: 2, remaining: 8 });
  });

  it("computes trial-to-paid over ended trials, null while none ended", () => {
    expect(summarizeFunnel({ users: [], entitlements: [] }, NOW).totals.trialToPaidRate).toBeNull();
    const report = summarizeFunnel(
      {
        users: [],
        entitlements: [
          ent({ plan: "pro", trialStartedAt: daysAgo(20), trialEndsAt: daysAgo(13) }),
          ent({ plan: "free", status: "expired", trialStartedAt: daysAgo(20), trialEndsAt: daysAgo(13) }),
          ent({ plan: "free", status: "expired", trialStartedAt: daysAgo(15), trialEndsAt: daysAgo(8) }),
          ent({ plan: "pro" }),
        ],
      },
      NOW,
    );
    expect(report.totals.convertedFromTrial).toBe(1);
    expect(report.totals.trialsDecided).toBe(3);
    expect(report.totals.trialToPaidRate).toBeCloseTo(1 / 3);
    expect(report.totals.paying.total).toBe(2);
  });

  it("counts a user who pays during the trial as converted and decided", () => {
    // Stripe's webhook leaves trialEndsAt in the future when the user upgrades on day 3.
    const midTrial = () => ent({ plan: "pro", trialStartedAt: daysAgo(3), trialEndsAt: daysAhead(4) });
    const report = summarizeFunnel(
      {
        users: [],
        entitlements: [
          midTrial(),
          midTrial(),
          ent({ plan: "free", status: "expired", trialStartedAt: daysAgo(10), trialEndsAt: daysAgo(3) }),
        ],
      },
      NOW,
    );
    expect(report.totals.convertedFromTrial).toBe(2);
    expect(report.totals.trialsDecided).toBe(3);
    expect(report.totals.trialToPaidRate).toBeCloseTo(2 / 3);
    expect(report.totals.activeTrials).toBe(0);
  });

  it("never reports more conversions than decided trials", () => {
    const report = summarizeFunnel(
      {
        users: [],
        entitlements: [
          ent({ plan: "pro", trialStartedAt: daysAgo(2), trialEndsAt: daysAhead(5) }),
          ent({ plan: "team", trialStartedAt: daysAgo(1), trialEndsAt: daysAhead(6) }),
        ],
      },
      NOW,
    );
    expect(report.totals.trialToPaidRate).toBe(1);
    expect(report.totals.convertedFromTrial).toBeLessThanOrEqual(report.totals.trialsDecided);
  });

  it("does not count an unpaid or failed first payment as a conversion", () => {
    const report = summarizeFunnel(
      {
        users: [],
        entitlements: [
          // Checkout completed but the subscription is incomplete: the checkout webhook
          // writes past_due. Trial still running: not decided yet.
          ent({ plan: "pro", status: "past_due", trialStartedAt: daysAgo(3), trialEndsAt: daysAhead(4) }),
          // First invoice failed after the trial: invoice.payment_failed writes past_due and the
          // failed invoice id. A decided trial that did not convert.
          ent({ plan: "pro", status: "past_due", trialStartedAt: daysAgo(10), trialEndsAt: daysAgo(3) }),
          // Failed first payment, then the subscription was deleted.
          ent({ plan: "team", status: "canceled", trialStartedAt: daysAgo(20), trialEndsAt: daysAgo(13) }),
          // Paid and active: the only conversion.
          ent({ plan: "pro", status: "active", trialStartedAt: daysAgo(30), trialEndsAt: daysAgo(23) }),
        ],
      },
      NOW,
    );
    expect(report.totals.convertedFromTrial).toBe(1);
    expect(report.totals.trialsDecided).toBe(3);
    expect(report.totals.trialToPaidRate).toBeCloseTo(1 / 3);
    expect(report.goal.paying).toBe(1);
  });

  it("keeps the goal at zero remaining once reached", () => {
    const entitlements = Array.from({ length: 12 }, () => ent({ plan: "pro", status: "active" }));
    expect(summarizeFunnel({ users: [], entitlements }, NOW).goal.remaining).toBe(0);
  });
});

describe("GET /api/admin/funnel", () => {
  const original = process.env.API_METRICS_TOKEN;
  beforeEach(() => {
    loadFunnelReport.mockReset();
    loadFunnelReport.mockResolvedValue(summarizeFunnel({ users: [{ createdAt: NOW }], entitlements: [] }, NOW));
  });
  afterEach(() => {
    if (original === undefined) delete process.env.API_METRICS_TOKEN;
    else process.env.API_METRICS_TOKEN = original;
  });

  async function call(headers: Record<string, string> = {}) {
    const { GET } = await import("@/app/api/admin/funnel/route");
    return GET(new Request("http://localhost/api/admin/funnel", { headers }));
  }

  it("refuses every request when API_METRICS_TOKEN is not set", async () => {
    delete process.env.API_METRICS_TOKEN;
    const res = await call({ "x-metrics-token": "" });
    expect(res.status).toBe(401);
    expect(loadFunnelReport).not.toHaveBeenCalled();
  });

  it("refuses a wrong token and accepts the right one, header or Bearer", async () => {
    process.env.API_METRICS_TOKEN = "s3cret-token";
    expect((await call({ "x-metrics-token": "nope" })).status).toBe(401);
    expect(loadFunnelReport).not.toHaveBeenCalled();
    expect((await call({ "x-metrics-token": "s3cret-token" })).status).toBe(200);
    const res = await call({ authorization: "Bearer s3cret-token" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.totals.users).toBe(1);
  });

  it("answers 503 without details when the database fails", async () => {
    process.env.API_METRICS_TOKEN = "s3cret-token";
    loadFunnelReport.mockRejectedValue(new Error("connection to postgres://user:pw@host failed"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call({ "x-metrics-token": "s3cret-token" });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("postgres");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("postgres");
    spy.mockRestore();
  });
});
