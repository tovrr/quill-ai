import { beforeEach, describe, expect, it, vi } from "vitest";

// The webhook route with Stripe and the database replaced by recorders: which rows it writes
// for each event. The signature check itself (constructEvent) is Stripe's and is not changed.

const mocks = vi.hoisted(() => ({
  event: null as unknown,
  subscription: null as unknown,
  calls: [] as Array<{ op: string; values?: unknown; set?: unknown; conflict?: unknown }>,
  transaction: vi.fn(() => {
    throw new Error("No transactions support in neon-http driver");
  }),
}));

vi.mock("@/lib/stripe/client", () => ({
  stripeClient: {
    stripe: {
      webhooks: { constructEvent: () => mocks.event },
      subscriptions: { retrieve: async () => mocks.subscription },
    },
  },
}));

vi.mock("@/db", () => ({
  db: {
    transaction: mocks.transaction,
    insert: () => ({
      values: (values: unknown) => ({
        onConflictDoUpdate: async (conflict: { set: unknown }) => {
          mocks.calls.push({ op: "upsert", values, set: conflict.set, conflict });
        },
      }),
    }),
    update: () => ({
      set: (set: unknown) => ({
        where: async () => {
          mocks.calls.push({ op: "update", set });
        },
      }),
    }),
  },
}));

vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
vi.stubEnv("STRIPE_PRICE_ID_TEAM", "price_team");

const { POST } = await import("@/app/api/stripe/webhook/route");

function webhookRequest() {
  return new Request("http://localhost/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": "t=1,v1=sig" },
    body: "{}",
  }) as unknown as Parameters<typeof POST>[0];
}

function subscription(status: string, price = "price_pro") {
  return {
    id: "sub_1",
    status,
    customer: "cus_1",
    items: { data: [{ price: { id: price }, current_period_start: 1_800_000_000, current_period_end: 1_802_592_000 }] },
  };
}

beforeEach(() => {
  mocks.calls = [];
  mocks.transaction.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("stripe webhook", () => {
  it("records a first payment in one upsert, without a transaction", async () => {
    mocks.event = {
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", subscription: "sub_1", metadata: { userId: "user_1" } } },
    };
    mocks.subscription = subscription("active");
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.calls).toHaveLength(1);
    expect(mocks.calls[0]).toMatchObject({
      op: "upsert",
      values: { userId: "user_1", plan: "pro", status: "active", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1" },
      set: { plan: "pro", status: "active", stripeSubscriptionId: "sub_1" },
    });
  });

  it("gives access to a subscription that starts in a Stripe trial", async () => {
    mocks.event = {
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", subscription: "sub_1", metadata: { userId: "user_1" } } },
    };
    mocks.subscription = subscription("trialing");
    await POST(webhookRequest());
    expect(mocks.calls[0]).toMatchObject({ values: { status: "active" } });
  });

  it("follows a subscription update: status, plan and period", async () => {
    mocks.event = { type: "customer.subscription.updated", data: { object: subscription("past_due", "price_team") } };
    mocks.subscription = subscription("past_due", "price_team");
    const res = await POST(webhookRequest());
    expect(res.status).toBe(200);
    expect(mocks.calls).toEqual([
      expect.objectContaining({
        op: "update",
        set: expect.objectContaining({
          plan: "team",
          status: "past_due",
          stripePriceId: "price_team",
          paidEndsAt: new Date(1_802_592_000 * 1000),
        }),
      }),
    ]);
  });

  it("writes Stripe's current state, not a late event's: an old 'active' after a cancellation", async () => {
    mocks.event = { type: "customer.subscription.updated", data: { object: subscription("active") } };
    mocks.subscription = subscription("canceled");
    await POST(webhookRequest());
    expect(mocks.calls[0]?.set).toMatchObject({ status: "canceled" });
  });

  it("keeps the stored plan when the price is unknown", async () => {
    mocks.event = { type: "customer.subscription.updated", data: { object: subscription("active", "price_other") } };
    mocks.subscription = subscription("active", "price_other");
    await POST(webhookRequest());
    const set = mocks.calls[0]?.set as Record<string, unknown>;
    expect(set).not.toHaveProperty("plan");
    expect(set.status).toBe("active");
  });

  it("reads the invoice's subscription from parent.subscription_details", async () => {
    mocks.event = {
      type: "invoice.payment_failed",
      data: { object: { id: "in_1", parent: { subscription_details: { subscription: "sub_1" } } } },
    };
    await POST(webhookRequest());
    expect(mocks.calls).toEqual([expect.objectContaining({ op: "update", set: expect.objectContaining({ status: "past_due" }) })]);

    mocks.calls = [];
    mocks.subscription = subscription("active");
    mocks.event = {
      type: "invoice.payment_succeeded",
      data: { object: { id: "in_2", parent: { subscription_details: { subscription: "sub_1" } } } },
    };
    await POST(webhookRequest());
    expect(mocks.calls).toEqual([expect.objectContaining({ op: "update", set: expect.objectContaining({ status: "active" }) })]);
  });
});
