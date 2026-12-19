import { NextRequest, NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { stripeClient } from "@/lib/stripe/client";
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
 * Asks Stripe too: the database learns about a payment only when the webhook lands, so a
 * subscription paid a moment ago (another tab, a double click) is not in it yet. The customer
 * is the stored one, or the one checkout would reuse for this e-mail (stripe/client.ts).
 */
async function stripeHasOpenSubscription(storedCustomerId: string | null, email: string | null): Promise<boolean> {
  const stripe = stripeClient.stripe;
  let customerId = storedCustomerId;
  if (!customerId && email) {
    const customers = await stripe.customers.list({ email, limit: 1 });
    customerId = customers.data[0]?.id ?? null;
  }
  if (!customerId) return false;
  const subscriptions = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  return subscriptions.data.some((subscription) => isOpenStripeSubscription(subscription.status));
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

    // One subscription per account: a second checkout would charge twice. A change of plan or
    // a card update goes through the billing portal instead.
    const entitlement = await getUserEntitlementByUserId(sessionData.user.id);
    if (
      hasOpenPaidSubscription(entitlement) ||
      (await stripeHasOpenSubscription(entitlement?.stripeCustomerId ?? null, sessionData.user.email ?? null))
    ) {
      return NextResponse.json(SUBSCRIPTION_EXISTS, { status: 409 });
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
