import { errorForLog } from "@/lib/observability/error-reporting";
import { NextRequest, NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { stripeClient } from "@/lib/stripe/client";
import { getProPriceId, PRO_SALES_OPEN, type PlanId } from "@/lib/stripe/types";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { hasOpenPaidSubscription, isOpenStripeSubscription } from "@/lib/stripe/subscription-state";

type CheckoutRequestBody = {
  plan?: PlanId;
};

const SUBSCRIPTION_EXISTS = {
  error: "You already have a subscription. Manage it from Settings > Plan and usage.",
  code: "subscription_exists",
  manageUrl: "/settings",
};

/**
 * Whether the stored customer still exists for the current Stripe key. A customer created with
 * the test keys does not exist in live mode (and a deleted one is gone): checkout must not fail
 * on it, it looks for another customer of the account instead.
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

/**
 * The Stripe customer of this account: the stored one, or the one a previous checkout created, which is
 * stored only once paid. The e-mail finds it, and the account id written by createCustomer decides.
 */
async function findStripeCustomerId(
  storedCustomerId: string | null,
  user: { id: string; email: string | null },
): Promise<string | null> {
  if (storedCustomerId && (await storedCustomerExists(storedCustomerId))) return storedCustomerId;
  if (!user.email) return null;
  const customers = await stripeClient.stripe.customers.list({ email: user.email, limit: 100 });
  return customers.data.find((customer) => customer.metadata?.userId === user.id)?.id ?? null;
}

/**
 * Asks Stripe too: the database learns about a payment only when the webhook lands, so a
 * subscription paid a moment ago (another tab, a double click) is not in it yet.
 */
async function stripeHasOpenSubscription(customerId: string): Promise<boolean> {
  const subscriptions = await stripeClient.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  return subscriptions.data.some((subscription) => isOpenStripeSubscription(subscription.status));
}

/** Closes a page. A simultaneous request may have closed it first; one just paid still fails. */
async function expireCheckoutSession(sessionId: string): Promise<void> {
  const { sessions } = stripeClient.stripe.checkout;
  try {
    await sessions.expire(sessionId);
  } catch (error) {
    if ((await sessions.retrieve(sessionId)).status !== "expired") throw error;
  }
}

/**
 * Closes the customer's checkout pages still open (another tab, a double click), so only the
 * newest one can be paid: two open pages could otherwise both be paid. Returns the newest page,
 * open or not.
 */
async function closeOpenCheckoutSessions(customerId: string): Promise<string | null> {
  const sessions = await stripeClient.stripe.checkout.sessions.list({ customer: customerId, limit: 100 });
  for (const session of sessions.data) {
    if (session.status === "open") await expireCheckoutSession(session.id);
  }
  return sessions.data[0]?.id ?? null;
}

export async function POST(req: NextRequest) {
  try {
    const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
    if (!sessionData?.user?.id) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as CheckoutRequestBody;
    const plan = body.plan;

    if (plan === "team") {
      return NextResponse.json({ error: "The Team plan is not available yet." }, { status: 403 });
    }
    if (plan !== "pro") {
      return NextResponse.json({ error: "Invalid plan selection" }, { status: 400 });
    }
    // Here too, not only on the page: an old tab or a direct call must not pay the old price.
    if (!PRO_SALES_OPEN) {
      return NextResponse.json({ error: "Pro is not on sale yet.", code: "sales_paused" }, { status: 503 });
    }
    const priceId = getProPriceId();
    if (!priceId) {
      return NextResponse.json({ error: "Plan is not configured for checkout" }, { status: 503 });
    }

    // One subscription per account: a second checkout would charge twice. A change of plan or
    // a card update goes through the billing portal instead.
    const entitlement = await getUserEntitlementByUserId(sessionData.user.id);
    if (hasOpenPaidSubscription(entitlement)) {
      return NextResponse.json(SUBSCRIPTION_EXISTS, { status: 409 });
    }
    const email = sessionData.user.email ?? null;
    const existingCustomerId = await findStripeCustomerId(entitlement?.stripeCustomerId ?? null, {
      id: sessionData.user.id,
      email,
    });
    if (existingCustomerId && (await stripeHasOpenSubscription(existingCustomerId))) {
      return NextResponse.json(SUBSCRIPTION_EXISTS, { status: 409 });
    }
    const customerId =
      existingCustomerId ??
      (await stripeClient.createCustomer({ id: sessionData.user.id, email: email ?? undefined })).id;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
    const checkoutSession = await stripeClient.createCheckoutSession({
      userId: sessionData.user.id,
      customerId,
      priceId,
      successUrl: `${appUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${appUrl}/pricing`,
      previousSessionId: existingCustomerId ? await closeOpenCheckoutSessions(existingCustomerId) : null,
    });

    if (!checkoutSession.url) {
      return NextResponse.json({ error: "Stripe did not return a checkout URL" }, { status: 502 });
    }

    return NextResponse.json({ url: checkoutSession.url });
  } catch (error) {
    console.error("Checkout route error:", errorForLog(error));
    return NextResponse.json({ error: "Checkout session creation failed" }, { status: 500 });
  }
}
