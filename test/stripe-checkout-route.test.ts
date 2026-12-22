import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  entitlement: null as unknown,
  createCheckoutSession: vi.fn(async () => ({ url: "https://checkout.stripe.test/s" })),
  customers: [] as Array<{ id: string }>,
  retrieve: vi.fn(async (id: string) => ({ id }) as { id: string; deleted?: boolean }),
  subscriptions: [] as Array<{ status: string }>,
  listedCustomer: null as string | null,
  openSessions: [] as Array<{ id: string }>,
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
    stripe: {
      customers: { list: async () => ({ data: mocks.customers }), retrieve: mocks.retrieve },
      checkout: {
        sessions: {
          list: async () => ({ data: mocks.openSessions }),
          expire: async (id: string) => {
            mocks.expired.push(id);
          },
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

// These tests cover checkout once sales are open; the closed state is in stripe-checkout-closed.test.tsx.
vi.mock("@/lib/stripe/checkout-open", () => ({ CHECKOUT_OPEN: true }));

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
  mocks.entitlement = null;
  mocks.customers = [];
  mocks.subscriptions = [];
  mocks.listedCustomer = null;
  mocks.openSessions = [];
  mocks.expired = [];
  mocks.createCheckoutSession.mockClear();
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
    mocks.customers = [{ id: "cus_by_email" }];
    mocks.subscriptions = [{ status: "active" }];
    const res = await POST(checkout());
    expect(res.status).toBe(409);
    expect(mocks.listedCustomer).toBe("cus_by_email");
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("uses the stored Stripe customer when there is one", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_stored" };
    mocks.subscriptions = [{ status: "trialing" }];
    expect((await POST(checkout())).status).toBe(409);
    expect(mocks.listedCustomer).toBe("cus_stored");
  });

  it("lets a customer whose subscriptions ended or never completed check out", async () => {
    mocks.customers = [{ id: "cus_1" }];
    mocks.subscriptions = [{ status: "canceled" }, { status: "incomplete" }, { status: "incomplete_expired" }];
    expect((await POST(checkout())).status).toBe(200);
  });

  it("closes the customer's checkout pages still open before opening a new one", async () => {
    mocks.customers = [{ id: "cus_1" }];
    mocks.openSessions = [{ id: "cs_tab1" }, { id: "cs_tab2" }];
    const res = await POST(checkout());
    expect(res.status).toBe(200);
    expect(mocks.expired).toEqual(["cs_tab1", "cs_tab2"]);
    expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("closes nothing when the account has no Stripe customer yet", async () => {
    mocks.openSessions = [{ id: "cs_other" }];
    expect((await POST(checkout())).status).toBe(200);
    expect(mocks.expired).toEqual([]);
  });

  it("ignores a stored customer that does not exist for this Stripe key (test customer in live mode)", async () => {
    mocks.entitlement = { plan: "free", status: "active", stripeCustomerId: "cus_test_only" };
    mocks.retrieve.mockRejectedValueOnce(Object.assign(new Error("No such customer"), { code: "resource_missing" }));
    mocks.customers = [{ id: "cus_live" }];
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
});
