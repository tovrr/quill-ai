import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import {
  entitlementStatusFromStripe,
  hasOpenPaidSubscription,
  invoiceSubscriptionId,
  isOpenStripeSubscription,
} from "@/lib/stripe/subscription-state";

describe("entitlementStatusFromStripe", () => {
  it("gives paid access for active and trialing", () => {
    expect(entitlementStatusFromStripe("active")).toBe("active");
    expect(entitlementStatusFromStripe("trialing")).toBe("active");
  });

  it("marks an ended subscription canceled", () => {
    expect(entitlementStatusFromStripe("canceled")).toBe("canceled");
    expect(entitlementStatusFromStripe("incomplete_expired")).toBe("canceled");
  });

  it("holds access for anything unpaid or unknown", () => {
    for (const status of ["past_due", "unpaid", "incomplete", "paused", "something_new"]) {
      expect(entitlementStatusFromStripe(status)).toBe("past_due");
    }
  });
});

describe("invoiceSubscriptionId", () => {
  it("reads parent.subscription_details (current API)", () => {
    const invoice = { parent: { subscription_details: { subscription: "sub_new" } } } as unknown as Stripe.Invoice;
    expect(invoiceSubscriptionId(invoice)).toBe("sub_new");
  });

  it("reads the old top-level field, as a string or an object", () => {
    expect(invoiceSubscriptionId({ subscription: "sub_old" } as unknown as Stripe.Invoice)).toBe("sub_old");
    expect(invoiceSubscriptionId({ subscription: { id: "sub_obj" } } as unknown as Stripe.Invoice)).toBe("sub_obj");
  });

  it("returns null for an invoice without a subscription", () => {
    expect(invoiceSubscriptionId({ parent: null } as unknown as Stripe.Invoice)).toBeNull();
  });
});

describe("hasOpenPaidSubscription", () => {
  const paid = { plan: "pro", status: "active", stripeSubscriptionId: "sub_1" };

  it("is true for an active or past due paid subscription", () => {
    expect(hasOpenPaidSubscription(paid)).toBe(true);
    expect(hasOpenPaidSubscription({ ...paid, plan: "team" })).toBe(true);
    expect(hasOpenPaidSubscription({ ...paid, status: "past_due" })).toBe(true);
  });

  it("is false for free, trial, canceled, expired or no subscription", () => {
    expect(hasOpenPaidSubscription(null)).toBe(false);
    expect(hasOpenPaidSubscription({ plan: "free", status: "active" })).toBe(false);
    expect(hasOpenPaidSubscription({ plan: "trial", status: "active" })).toBe(false);
    expect(hasOpenPaidSubscription({ ...paid, status: "canceled" })).toBe(false);
    expect(hasOpenPaidSubscription({ ...paid, status: "expired" })).toBe(false);
    expect(hasOpenPaidSubscription({ ...paid, stripeSubscriptionId: null })).toBe(false);
  });
});

describe("isOpenStripeSubscription", () => {
  it("counts what still bills, not what ended or never completed", () => {
    for (const status of ["active", "trialing", "past_due", "unpaid"]) expect(isOpenStripeSubscription(status)).toBe(true);
    for (const status of ["canceled", "incomplete", "incomplete_expired", "paused"]) expect(isOpenStripeSubscription(status)).toBe(false);
  });
});
