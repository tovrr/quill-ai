import type Stripe from "stripe";

// How a Stripe subscription maps onto user_entitlement. Pure functions, used by the webhook
// (src/app/api/stripe/webhook/route.ts) and the checkout route, and tested on their own.

export type EntitlementStatus = "active" | "expired" | "canceled" | "past_due";

/**
 * Stripe's subscription status as ours. A paid plan unlocks only with "active"
 * (src/lib/auth/entitlements.ts), so a trial in Stripe counts as active, an unpaid or
 * incomplete one as past_due, and an ended one as canceled.
 */
export function entitlementStatusFromStripe(status: Stripe.Subscription.Status | string): EntitlementStatus {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      // past_due, unpaid, incomplete, paused and anything new: no paid access until Stripe says so.
      return "past_due";
  }
}

/**
 * The subscription an invoice belongs to. Since the 2025 API versions it sits under
 * parent.subscription_details; older payloads had it at the top level.
 */
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const fromParent = invoice.parent?.subscription_details?.subscription;
  const legacy = (invoice as Stripe.Invoice & { subscription?: string | { id: string } | null }).subscription;
  const value = fromParent ?? legacy;
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.id === "string") return value.id;
  return null;
}

type EntitlementForCheckout = {
  plan?: string | null;
  status?: string | null;
  stripeSubscriptionId?: string | null;
} | null | undefined;

/**
 * A user who already has a paid Stripe subscription (active, or past due and still in
 * Stripe's retry period) must not start a second one: checkout sends them to the portal.
 */
export function hasOpenPaidSubscription(entitlement: EntitlementForCheckout): boolean {
  if (!entitlement?.stripeSubscriptionId) return false;
  if (entitlement.plan !== "pro" && entitlement.plan !== "team") return false;
  return entitlement.status === "active" || entitlement.status === "past_due";
}

/**
 * Stripe statuses of a subscription that still bills, or is about to: a new checkout for the
 * same customer would open a second one.
 */
export function isOpenStripeSubscription(status: Stripe.Subscription.Status | string): boolean {
  // "incomplete" is left out: a first payment that failed must be able to try again.
  return status === "active" || status === "trialing" || status === "past_due" || status === "unpaid";
}
