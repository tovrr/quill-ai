import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  entitlement: null as unknown,
  createPortalSession: vi.fn(async () => ({ url: "https://billing.stripe.test/p" })),
}));

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user_1" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({ getUserEntitlementByUserId: async () => mocks.entitlement }));
vi.mock("@/lib/stripe/client", () => ({ stripeClient: { createPortalSession: mocks.createPortalSession } }));

import { GET } from "@/app/api/stripe/portal/route";

const call = () => GET(new NextRequest("https://nirlo.test/api/stripe/portal"));

describe("GET /api/stripe/portal", () => {
  beforeEach(() => {
    mocks.entitlement = { stripeCustomerId: "cus_1" };
    mocks.createPortalSession.mockReset();
    mocks.createPortalSession.mockResolvedValue({ url: "https://billing.stripe.test/p" });
  });

  it("redirects to the Stripe portal for a known customer", async () => {
    const res = await call();
    expect(res.headers.get("location")).toBe("https://billing.stripe.test/p");
  });

  it("treats a customer missing in this Stripe mode as no billing account", async () => {
    mocks.createPortalSession.mockRejectedValue(Object.assign(new Error("No such customer"), { code: "resource_missing" }));
    const res = await call();
    expect(res.headers.get("location")).toBe("https://nirlo.test/settings?billing=missing");
  });

  it("keeps billing=error for any other Stripe failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.createPortalSession.mockRejectedValue(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    const res = await call();
    expect(res.headers.get("location")).toBe("https://nirlo.test/settings?billing=error");
  });

  it("redirects to billing=missing when no customer is stored", async () => {
    mocks.entitlement = { stripeCustomerId: null };
    const res = await call();
    expect(res.headers.get("location")).toBe("https://nirlo.test/settings?billing=missing");
    expect(mocks.createPortalSession).not.toHaveBeenCalled();
  });
});
