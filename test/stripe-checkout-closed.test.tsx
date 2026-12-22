import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({
  open: false,
  stripeCalls: 0,
  createPortalSession: vi.fn(async () => ({ url: "https://billing.stripe.test/p" })),
}));

vi.mock("@/lib/stripe/checkout-open", () => ({
  get CHECKOUT_OPEN() {
    return mocks.open;
  },
}));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user_1", email: "buyer@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  getUserEntitlementByUserId: async () => ({ plan: "pro", status: "active", stripeCustomerId: "cus_1" }),
}));
vi.mock("@/lib/stripe/client", () => ({
  stripeClient: {
    createPortalSession: mocks.createPortalSession,
    createCheckoutSession: async () => {
      mocks.stripeCalls++;
      return { url: "https://checkout.stripe.test/s" };
    },
    get stripe() {
      mocks.stripeCalls++;
      throw new Error("Stripe must not be called while checkout is closed");
    },
  },
}));

const { POST } = await import("@/app/api/stripe/checkout/route");
const { GET } = await import("@/app/api/stripe/portal/route");
const { default: PricingPage } = await import("@/app/pricing/page");
const { NextRequest } = await import("next/server");

beforeEach(() => {
  mocks.open = false;
  mocks.stripeCalls = 0;
});

describe("paid plans while checkout is closed", () => {
  it("refuses a direct call to the checkout route without touching Stripe", async () => {
    for (const plan of ["pro", "team"]) {
      const res = await POST(
        new NextRequest("http://localhost/api/stripe/checkout", { method: "POST", body: JSON.stringify({ plan }) }),
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: "checkout_closed" });
    }
    expect(mocks.stripeCalls).toBe(0);
  });

  it("shows no Start Pro button, and shows it again once sales open", () => {
    const closed = renderToStaticMarkup(createElement(PricingPage));
    expect(closed).not.toContain("Start Pro");
    expect(closed).not.toContain("right away");
    expect(closed).toContain("Pro subscriptions are not open yet");

    mocks.open = true;
    const open = renderToStaticMarkup(createElement(PricingPage));
    expect(open).toContain("Start Pro");
    expect(open).not.toContain("Pro subscriptions are not open yet");
  });

  it("still opens the billing portal for a subscriber", async () => {
    const res = await GET(new NextRequest("http://localhost/api/stripe/portal"));
    expect(res.headers.get("location")).toBe("https://billing.stripe.test/p");
  });
});
