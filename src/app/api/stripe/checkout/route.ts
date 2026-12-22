import { NextRequest, NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { stripeClient } from "@/lib/stripe/client";
import { CHECKOUT_OPEN } from "@/lib/stripe/checkout-open";
import { getStripePriceId, type PlanId } from "@/lib/stripe/types";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { hasOpenPaidSubscription, isOpenStripeSubscription } from "@/lib/stripe/subscription-state";

type CheckoutRequestBody = {
  plan?: PlanId;
};

const SUBSCRIPTION_EXISTS = {
  error: "You already have a subscription. Manage it from Settings > Billing & Subscription.",
  code: "subscription_exists",
  manageUrl: "/settings",
};

/**
 * Whether the stored customer still exists for the current Stripe key. A customer created with
 * the test keys does not exist in live mode (and a deleted one is gone): checkout must not fail
 * on it, it falls back to the e-mail lookup instead.
 */
async function storedCustomerExists(customerId: string): Promise<boolean> {
  try {
    const customer = await stripeClient.stripe.customers.retrieve(customerId);
    return !("deleted" in customer && customer.deleted);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "resource_missing") return false;
    throw error;
  }
}

/** The Stripe customer of this account: the stored one, or the one checkout reuses for the e-mail. */
async function findStripeCustomerId(storedCustomerId: string | null, email: string | null): Promise<string | null> {
  if (storedCustomerId && (await storedCustomerExists(storedCustomerId))) return storedCustomerId;
  if (!email) return null;
  const customers = await stripeClient.stripe.customers.list({ email, limit: 1 });
  return customers.data[0]?.id ?? null;
}

/**
 * Asks Stripe too: the database learns about a payment only when the webhook lands, so a
 * subscription paid a moment ago (another tab, a double click) is not in it yet.
 */
async function stripeHasOpenSubscription(customerId: string): Promise<boolean> {
  const subscriptions = await stripeClient.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  return subscriptions.data.some((subscription) => isOpenStripeSubscription(subscription.status));
}

/**
 * Closes the customer's checkout pages still open (another tab, a double click), so only the
 * newest one can be paid: two open pages could otherwise both be paid.
 */
async function expireOpenCheckoutSessions(customerId: string): Promise<void> {
  const sessions = await stripeClient.stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 20 });
  for (const session of sessions.data) {
    await stripeClient.stripe.checkout.sessions.expire(session.id);
  }
}

export async function POST(req: NextRequest) {
  try {
    const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
    if (!sessionData?.user?.id) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as CheckoutRequestBody;
    const plan = body.plan;

    if (plan !== "pro" && plan !== "team") {
      return NextResponse.json({ error: "Invalid plan selection" }, { status: 400 });
    }

    // Hiding the button is not enough: the route can be called directly. Checked before any Stripe call.
    if (!CHECKOUT_OPEN) {
      return NextResponse.json(
        { error: "Paid plans are not available yet.", code: "checkout_closed" },
        { status: 503 },
      );
    }

    // One subscription per account: a second checkout would charge twice. A change of plan or
    // a card update goes through the billing portal instead.
    const entitlement = await getUserEntitlementByUserId(sessionData.user.id);
    if (hasOpenPaidSubscription(entitlement)) {
      return NextResponse.json(SUBSCRIPTION_EXISTS, { status: 409 });
    }
    const customerId = await findStripeCustomerId(entitlement?.stripeCustomerId ?? null, sessionData.user.email ?? null);
    if (customerId) {
      if (await stripeHasOpenSubscription(customerId)) {
        return NextResponse.json(SUBSCRIPTION_EXISTS, { status: 409 });
      }
      await expireOpenCheckoutSessions(customerId);
    }

    const priceId = getStripePriceId(plan);
    if (!priceId) {
      return NextResponse.json({ error: "Plan is not configured for checkout" }, { status: 503 });
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
    const checkoutSession = await stripeClient.createCheckoutSession({
      userId: sessionData.user.id,
      customerEmail: sessionData.user.email ?? undefined,
      priceId,
      mode: "subscription",
      successUrl: `${appUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${appUrl}/pricing`,
    });

    if (!checkoutSession.url) {
      return NextResponse.json({ error: "Stripe did not return a checkout URL" }, { status: 502 });
    }

    return NextResponse.json({ url: checkoutSession.url });
  } catch (error) {
    console.error("Checkout route error:", error);
    return NextResponse.json({ error: "Checkout session creation failed" }, { status: 500 });
  }
}
