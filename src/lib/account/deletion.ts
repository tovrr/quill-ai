import "server-only";
import type Stripe from "stripe";
import { APIError } from "better-auth/api";
import { ACCOUNT_DELETION_CODES } from "@/lib/account/deletion-messages";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { stripeClient } from "@/lib/stripe/client";
import { isOpenStripeSubscription } from "@/lib/stripe/subscription-state";

/** A subscription that will bill again: open in Stripe, with no end planned. */
export function willRenew(
  subscription: Pick<Stripe.Subscription, "status" | "cancel_at_period_end" | "cancel_at">,
): boolean {
  if (!isOpenStripeSubscription(subscription.status)) return false;
  return !subscription.cancel_at_period_end && !subscription.cancel_at;
}

/** A customer saved with other Stripe keys, or deleted in Stripe, has nothing left to bill. */
async function customerHasRenewingSubscription(customerId: string): Promise<boolean> {
  try {
    const { data } = await stripeClient.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
    return data.some(willRenew);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "resource_missing") return false;
    throw error;
  }
}

/**
 * Read in Stripe, not in the database: a payment or a cancellation made a moment ago is not in
 * the database until the webhook lands. The e-mail lookup finds what checkout would reuse.
 */
async function hasRenewingSubscription(user: { id: string; email: string }): Promise<boolean> {
  const entitlement = await getUserEntitlementByUserId(user.id);
  const customerIds = new Set<string>();
  if (entitlement?.stripeCustomerId) customerIds.add(entitlement.stripeCustomerId);

  // Without Stripe (local development), an account that never paid can still be deleted.
  if (!process.env.STRIPE_SECRET_KEY && customerIds.size === 0) return false;

  const byEmail = await stripeClient.stripe.customers.list({ email: user.email, limit: 10 });
  for (const customer of byEmail.data) customerIds.add(customer.id);

  for (const customerId of customerIds) {
    if (await customerHasRenewingSubscription(customerId)) return true;
  }
  return false;
}

/**
 * Better Auth's beforeDelete hook (src/lib/auth/server.ts): throwing stops the deletion. Deleting
 * the account does not stop a Stripe subscription, so one that renews has to be cancelled first.
 */
export async function assertAccountCanBeDeleted(user: { id: string; email: string }): Promise<void> {
  let renews: boolean;
  try {
    renews = await hasRenewingSubscription(user);
  } catch (error) {
    console.error("Account deletion: subscription check failed:", error);
    throw new APIError("SERVICE_UNAVAILABLE", {
      code: ACCOUNT_DELETION_CODES.checkFailed,
      message: "Subscription check failed",
    });
  }
  if (renews) {
    throw new APIError("CONFLICT", {
      code: ACCOUNT_DELETION_CODES.subscriptionActive,
      message: "Subscription still active",
    });
  }
}
