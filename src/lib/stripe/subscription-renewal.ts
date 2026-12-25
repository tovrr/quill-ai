import "server-only";
import type Stripe from "stripe";
import { stripeClient } from "@/lib/stripe/client";

/** The settings page waits for this answer, so it is short. */
export const RENEWAL_READ_TIMEOUT_MS = 2_000;

function isBilledNextPeriod(subscription: Stripe.Subscription): boolean {
  if (subscription.status !== "active" && subscription.status !== "trialing") return false;
  return !subscription.cancel_at_period_end && !subscription.cancel_at && !subscription.pause_collection;
}

/**
 * Whether Stripe will bill this subscription at the end of its period. The database does not hold
 * a planned cancellation, so it is read in Stripe. False also when Stripe is slow, fails or does
 * not know the subscription: the page then announces no payment. Never throws.
 */
export async function subscriptionRenews(subscriptionId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), RENEWAL_READ_TIMEOUT_MS);
    });
    const read = stripeClient.stripe.subscriptions.retrieve(subscriptionId, undefined, {
      timeout: RENEWAL_READ_TIMEOUT_MS,
      maxNetworkRetries: 0,
    });
    return isBilledNextPeriod(await Promise.race([read, tooLong]));
  } catch (error) {
    const { code, type } = (error ?? {}) as { code?: string; type?: string };
    console.warn(JSON.stringify({ event: "settings.renewal_read.failed", reason: code ?? type ?? "timeout_or_unavailable" }));
    return false;
  } finally {
    clearTimeout(timer);
  }
}
