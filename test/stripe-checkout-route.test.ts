import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  entitlement: null as unknown,
  createCheckoutSession: vi.fn(async (_input: Record<string, unknown>) => ({ url: "https://checkout.stripe.test/s" })),
  createCustomer: vi.fn(async (_user: Record<string, unknown>) => ({ id: "cus_new" })),
  customers: [] as Array<{ id: string; metadata?: Record<string, string> }>,
  listCustomers: vi.fn(),
  retrieve: vi.fn(async (id: string) => ({ id }) as { id: string; deleted?: boolean }),
  subscriptions: [] as Array<{ status: string }>,
  listedCustomer: null as string | null,
  sessions: [] as Array<{ id: string; status: string }>,
  /** Current status in Stripe, which can differ from the list read a moment before. */
  stripeSessions: new Map<string, string>(),
  expired: [] as string[],
}));

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user_1", email: "buyer@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({ getUserEntitlementByUserId: async () => mocks.entitlement }));
vi.mock("@/lib/stripe/client", () => ({
  stripeClient: {
    createCheckoutSession: mocks.createCheckoutSession,
    createCustomer: mocks.createCustomer,
    stripe: {
      customers: { list: mocks.listCustomers, retrieve: mocks.retrieve },
      checkout: {
        sessions: {
          list: async () => {
            for (const { id, status } of mocks.sessions) {
              if (!mocks.stripeSessions.has(id)) mocks.stripeSessions.set(id, status);
            }
            return { data: mocks.sessions };
          },
          // Like Stripe: only an open page can be closed.
          expire: async (id: string) => {
            const session = mocks.stripeSessions.get(id);
            if (session !== "open") throw new Error(`Session is ${session}`);
            mocks.stripeSessions.set(id, "expired");
            mocks.expired.push(id);
          },
          retrieve: async (id: string) => ({ id, status: mocks.stripeSessions.get(id) }),
        },
      },
      subscriptions: {
        list: async ({ customer }: { customer: string }) => {
          mocks.listedCustomer = customer;
          return { data: mocks.subscriptions };
        },
      },
    },
  },
}));

const sales = vi.hoisted(() => ({ open: true }));
vi.mock("@/lib/stripe/types", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe/types")>()),
  get PRO_SALES_OPEN() {
    return sales.open;
  },
}));

vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test");

const { POST } = await import("@/app/api/stripe/checkout/route");

function checkout(plan = "pro") {
  return new Request("http://localhost/api/stripe/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan }),
  }) as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
  sales.open = true;
  mocks.entitlement = null;
  mocks.customers = [];
  mocks.subscriptions = [];
  mocks.listedCustomer = null;
  mocks.sessions = [];
  mocks.stripeSessions.clear();
  mocks.expired = [];
  mocks.createCheckoutSession.mockClear();
  mocks.createCustomer.mockClear();
  // Like Stripe: the customers with this e-mail, `limit` at most.
  mocks.listCustomers.mockReset();
  mocks.listCustomers.mockImplementation(async ({ email, limit = 10 }: { email?: string; limit?: number }) => ({
    data: email === "buyer@example.test" ? mocks.customers.slice(0, limit) : [],
  }));
  mocks.retrieve.mockReset();
  mocks.retrieve.mockImplementation(async (id: string) => ({ id }));
});

describe("stripe checkout", () => {
  it("refuses a second subscription and points to Settings", async () => {
    mocks.entitlement = { plan: "pro", status: "active", stripeSubscriptionId: "sub_1" };
    const res = await POST(checkout());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "subscription_exists", manageUrl: "/settings" });
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("lets a free account, or one whose subscription ended, check out", async () => {
    for (const entitlement of [null, { plan: "free", status: "active" }, { plan: "pro", status: "canceled", stripeSubscriptionId: "sub_1" }]) {
      mocks.entitlement = entitlement;
      const res = await POST(checkout());
      expect(res.status).toBe(200);
    }
    expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(3);
  });

  it("asks Stripe too: a subscription paid before the webhook landed blocks a second checkout", async () => {
    mocks.entitlement = { plan: "trial", status: "active" };
    mocks.customers = [{ id: "cus_by_email", metadata: { userId: "user_1" } }];
    mocks.subscriptions = [{ status: "active" }];
    const res = await POST(checkout());
    expect(res.status).toBe(409);
    expect(mocks.listedCustomer).toBe("cus_by_email");
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("reuses a customer of this account only, whatever the others with the same e-mail", async () => {
    const others = [{ id: "cus_none" }, { id: "cus_empty", metadata: {} }, { id: "cus_other", metadata: { userId: "user_2" } }];
    mocks.customers = others;
    mocks.subscriptions = [{ status: "active" }];
    mocks.sessions = [{ id: "cs_other", status: "open" }];
    expect((await POST(checkout())).status).toBe(200);
    expect(mocks.listedCustomer).toBeNull();
    expect(mocks.expired).toEqual([]);
    expect(mocks.createCheckoutSession.mock.calls[0][0]).toMatchObject({ customerId: "cus_new", previousSessionId: null });

    mocks.subscriptions = [];
    mocks.customers = [...others, ...Array.from({ length: 96 }, (_, i) => ({ id: `cus_old_${i}` })), { id: "cus_mine", metadata: { userId: "user_1" } }];
    expect((await POST(checkout())).status).toBe(200);
    expect(mocks.createCheckoutSession.mock.calls[1][0]).toMatchObject({ customerId: "cus_mine" });
  });

  it("uses the stored Stripe customer when there is one", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_stored" };
    mocks.subscriptions = [{ status: "trialing" }];
    expect((await POST(checkout())).status).toBe(409);
    expect(mocks.listedCustomer).toBe("cus_stored");
  });

  it("lets a customer whose subscriptions ended or never completed check out", async () => {
    mocks.customers = [{ id: "cus_1", metadata: { userId: "user_1" } }];
    mocks.subscriptions = [{ status: "canceled" }, { status: "incomplete" }, { status: "incomplete_expired" }];
    expect((await POST(checkout())).status).toBe(200);
  });

  it("closes the customer's checkout pages still open before opening a new one", async () => {
    mocks.customers = [{ id: "cus_1", metadata: { userId: "user_1" } }];
    mocks.sessions = [
      { id: "cs_tab2", status: "open" },
      { id: "cs_tab1", status: "open" },
      { id: "cs_old", status: "expired" },
    ];
    const res = await POST(checkout());
    expect(res.status).toBe(200);
    expect(mocks.expired).toEqual(["cs_tab2", "cs_tab1"]);
    expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(1);
    expect(mocks.createCheckoutSession.mock.calls[0][0]).toMatchObject({ customerId: "cus_1", previousSessionId: "cs_tab2" });
  });

  it("answers two simultaneous requests with the same page, though only one closes the old page", async () => {
    mocks.customers = [{ id: "cus_1", metadata: { userId: "user_1" } }];
    mocks.sessions = [{ id: "cs_open", status: "open" }];
    const responses = await Promise.all([POST(checkout()), POST(checkout())]);
    expect(responses.map((res) => res.status)).toEqual([200, 200]);
    expect(mocks.expired).toEqual(["cs_open"]);
    // Same input, so same idempotency key (test/stripe-idempotency.test.ts).
    const [[first], [second]] = mocks.createCheckoutSession.mock.calls;
    expect(first).toEqual(second);
    expect(first).toMatchObject({ previousSessionId: "cs_open" });
  });

  it("opens no new page when the old one was paid in the meantime", async () => {
    mocks.customers = [{ id: "cus_1", metadata: { userId: "user_1" } }];
    mocks.sessions = [{ id: "cs_open", status: "open" }];
    mocks.stripeSessions.set("cs_open", "complete");
    expect((await POST(checkout())).status).toBe(500);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("closes nothing when the account has no Stripe customer yet", async () => {
    mocks.sessions = [{ id: "cs_other", status: "open" }];
    expect((await POST(checkout())).status).toBe(200);
    expect(mocks.expired).toEqual([]);
  });

  it("ignores a stored customer that does not exist for this Stripe key (test customer in live mode)", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_test_only" };
    mocks.retrieve.mockRejectedValueOnce(Object.assign(new Error("No such customer"), { code: "resource_missing" }));
    mocks.customers = [{ id: "cus_live", metadata: { userId: "user_1" } }];
    const res = await POST(checkout());
    expect(res.status).toBe(200);
    expect(mocks.listedCustomer).toBe("cus_live");
    expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("ignores a stored customer that was deleted", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_deleted" };
    mocks.retrieve.mockResolvedValueOnce({ id: "cus_deleted", deleted: true });
    const res = await POST(checkout());
    expect(res.status).toBe(200);
    expect(mocks.listedCustomer).toBeNull();
  });

  it("still fails closed when Stripe cannot be reached", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_stored" };
    mocks.retrieve.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    const res = await POST(checkout());
    expect(res.status).toBe(500);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("refuses the Team plan, even with a price configured, before asking Stripe anything", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_TEAM", "price_team");
    const res = await POST(checkout("team"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "The Team plan is not available yet." });
    expect(mocks.createCustomer).not.toHaveBeenCalled();
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("sells nothing while sales are paused, and asks Stripe nothing", async () => {
    sales.open = false;
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_stored" };
    const res = await POST(checkout());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Pro is not on sale yet.", code: "sales_paused" });
    for (const call of [mocks.retrieve, mocks.listCustomers, mocks.createCustomer, mocks.createCheckoutSession]) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("refuses a plan that does not exist", async () => {
    expect((await POST(checkout("free"))).status).toBe(400);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("creates a customer for a first purchase, and charges the stored one afterwards", async () => {
    await POST(checkout());
    expect(mocks.createCustomer).toHaveBeenCalledWith({ id: "user_1", email: "buyer@example.test" });
    expect(mocks.createCheckoutSession.mock.calls[0][0]).toMatchObject({
      customerId: "cus_new",
      priceId: "price_pro",
      previousSessionId: null,
    });

    mocks.entitlement = { plan: "pro", status: "canceled", stripeSubscriptionId: "sub_1", stripeCustomerId: "cus_stored" };
    mocks.customers = [{ id: "cus_same_email", metadata: { userId: "user_1" } }];
    await POST(checkout());
    expect(mocks.createCustomer).toHaveBeenCalledTimes(1);
    expect(mocks.createCheckoutSession.mock.calls[1][0]).toMatchObject({ customerId: "cus_stored" });
  });
});
