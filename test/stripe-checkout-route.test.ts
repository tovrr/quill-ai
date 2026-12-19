import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  entitlement: null as unknown,
  createCheckoutSession: vi.fn(async () => ({ url: "https://checkout.stripe.test/s" })),
}));

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user_1", email: "buyer@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({ getUserEntitlementByUserId: async () => mocks.entitlement }));
vi.mock("@/lib/stripe/client", () => ({ stripeClient: { createCheckoutSession: mocks.createCheckoutSession } }));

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
  mocks.createCheckoutSession.mockClear();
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
});
