import "server-only";
import { createHash } from "node:crypto";
import Stripe from "stripe";

let stripeInstance: Stripe | null = null;

function ensureStripe(): Stripe {
  if (stripeInstance) return stripeInstance;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error("Missing STRIPE_SECRET_KEY environment variable");
  }
  stripeInstance = new Stripe(key, {
    apiVersion: "2026-08-26.dahlia",
    typescript: true,
  });
  return stripeInstance;
}

const IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;

/**
 * The same request in the same ten-minute slot of the clock gets the same key, so Stripe answers
 * with the same object instead of creating a second one. Two requests on either side of a slot's
 * end get different keys. Not longer slots: Stripe also replays an error saved under a key.
 */
function idempotencyKey(kind: string, params: unknown): string {
  const window = Math.floor(Date.now() / IDEMPOTENCY_WINDOW_MS);
  return `${kind}-${window}-${createHash("sha256").update(JSON.stringify(params)).digest("hex")}`;
}

export const stripeClient = {
  // note: Stripe is created lazily to avoid build-time throws when env vars are absent

  /**
   * Raw Stripe SDK instance, lazily initialized. Use for any operation not
   * covered by the helper methods below (e.g. subscriptions.retrieve in the
   * webhook handler).
   */
  get stripe(): Stripe {
    return ensureStripe();
  },

  /** Two requests at the same moment (a double click) get the same customer. */
  createCustomer: async (user: { id: string; email?: string; name?: string }) => {
    const params: Stripe.CustomerCreateParams = { email: user.email, name: user.name, metadata: { userId: user.id } };
    return ensureStripe().customers.create(params, { idempotencyKey: idempotencyKey("customer", params) });
  },

  /**
   * Opens the payment page of a subscription. `previousSessionId` is the customer's newest
   * checkout page, whatever its state: two requests at the same moment see the same one and get
   * the same page, while a later request sees a new one and gets a new page.
   */
  createCheckoutSession: async (input: {
    userId: string;
    customerId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    previousSessionId: string | null;
  }) => {
    const params: Stripe.Checkout.SessionCreateParams = {
      customer: input.customerId,
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata: { userId: input.userId },
      // apiVersion 2026-08-26.dahlia defaults new subscriptions to "flexible"
      // billing mode, which changes proration/trial/cancellation math. Pin
      // "classic" to keep existing billing behavior unchanged by this SDK bump.
      subscription_data: { billing_mode: { type: "classic" } },
    };
    return ensureStripe().checkout.sessions.create(params, {
      idempotencyKey: idempotencyKey("checkout", { ...params, previousSessionId: input.previousSessionId }),
    });
  },

  createPortalSession: async (params: { customerId: string; returnUrl: string }) => {
    const stripe = ensureStripe();
    return stripe.billingPortal.sessions.create({
      customer: params.customerId,
      return_url: params.returnUrl,
    });
  },
};
