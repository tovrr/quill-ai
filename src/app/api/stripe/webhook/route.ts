import { errorForLog } from "@/lib/observability/error-reporting";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { db } from "@/db";
import { userEntitlements, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { stripeClient } from "@/lib/stripe/client";
import { getPlanFromStripePriceId } from "@/lib/stripe/types";
import { entitlementStatusFromStripe, invoiceSubscriptionId } from "@/lib/stripe/subscription-state";

const WH_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

function asString(value: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined): string | null {
  if (typeof value === "string") return value;
  if (value && "id" in value && typeof value.id === "string") return value.id;
  return null;
}

// Stripe removed the top-level Subscription.current_period_start/end fields
// (apiVersion 2026-08-26.dahlia); the billing period now only lives on each
// subscription item. Reading it from there works on both classic and
// flexible billing mode subscriptions.
function getSubscriptionPeriod(subscription: Stripe.Subscription): { start: number | null; end: number | null } {
  const item = subscription.items.data[0];
  return {
    start: typeof item?.current_period_start === "number" ? item.current_period_start : null,
    end: typeof item?.current_period_end === "number" ? item.current_period_end : null,
  };
}

async function handleCheckoutCompleted(event: Stripe.Event) {
  const checkoutSession = event.data.object as Stripe.Checkout.Session;
  const userId = checkoutSession.metadata?.userId;

  if (!userId || checkoutSession.mode !== "subscription" || !checkoutSession.subscription) {
    return { received: true };
  }

  const subscriptionId =
    typeof checkoutSession.subscription === "string" ? checkoutSession.subscription : checkoutSession.subscription.id;
  const subscription = (await stripeClient.stripe.subscriptions.retrieve(
    subscriptionId,
  )) as unknown as Stripe.Subscription;
  const customerId = asString(subscription.customer);
  const { start: periodStart, end: periodEnd } = getSubscriptionPeriod(subscription);
  const stripePriceId = subscription.items.data[0]?.price.id ?? null;
  const plan = getPlanFromStripePriceId(stripePriceId);
  // Refused with an error, so that Stripe shows the event as failed and sends it again: the
  // access opens by itself once the price is configured.
  if (!plan) throw new Error(`Unknown price ${stripePriceId} on subscription ${subscription.id}: no plan opened`);
  if (!(await db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true } }))) {
    throw new Error(`Subscription ${subscription.id} was paid for an account that no longer exists`);
  }
  const status = entitlementStatusFromStripe(subscription.status);

  const values = {
    plan,
    status,
    paidStartsAt: periodStart ? new Date(periodStart * 1000) : null,
    paidEndsAt: periodEnd ? new Date(periodEnd * 1000) : null,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscription.id,
    stripePriceId,
    stripeInvoiceId: null,
    webhookProcessedAt: new Date(),
    updatedAt: new Date(),
  };

  // One statement: the neon-http driver has no transactions (db.transaction throws), and
  // userId is unique, so an upsert covers both the first payment and a returning customer.
  await db
    .insert(userEntitlements)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: userEntitlements.userId,
      set: values,
      // An old event sent again for a subscription that ended since must not replace a newer one.
      setWhere: status === "canceled" ? eq(userEntitlements.stripeSubscriptionId, subscription.id) : undefined,
    });

  return { received: true };
}

/**
 * Makes the row of a subscription follow Stripe's current status, plan and period. Stripe does
 * not deliver events in order, and a late one must not undo a newer change (an old "active" after
 * "deleted", an old "payment failed" after the payment), so the subscription is read again, as it
 * is now, rather than taken from the event.
 */
async function syncSubscription(subscriptionId: string, invoiceId?: string) {
  const subscription = (await stripeClient.stripe.subscriptions.retrieve(
    subscriptionId,
  )) as unknown as Stripe.Subscription;
  const { start: periodStart, end: periodEnd } = getSubscriptionPeriod(subscription);
  const stripePriceId = subscription.items.data[0]?.price.id ?? null;
  const plan = getPlanFromStripePriceId(stripePriceId);
  if (!plan) {
    console.error(`Unknown price ${stripePriceId} on subscription ${subscription.id}: stored plan kept`);
  }

  await db
    .update(userEntitlements)
    .set({
      // An unknown price opens nothing: the plan already paid for stays, with Stripe's status.
      ...(plan ? { plan } : {}),
      ...(invoiceId ? { stripeInvoiceId: invoiceId } : {}),
      status: entitlementStatusFromStripe(subscription.status),
      paidStartsAt: periodStart ? new Date(periodStart * 1000) : null,
      paidEndsAt: periodEnd ? new Date(periodEnd * 1000) : null,
      stripePriceId,
      webhookProcessedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(userEntitlements.stripeSubscriptionId, subscription.id));
}

/** A payment that worked or failed. */
async function handleInvoice(event: Stripe.Event) {
  const invoice = event.data.object as Stripe.Invoice;
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (subscriptionId) await syncSubscription(subscriptionId, invoice.id);
}

/** A change made in Stripe: plan switched in the portal, payment given up, trial ended. */
async function handleSubscriptionUpdated(event: Stripe.Event) {
  await syncSubscription((event.data.object as Stripe.Subscription).id);
}

async function handleSubscriptionDeleted(event: Stripe.Event) {
  const subscription = event.data.object as Stripe.Subscription;

  await db
    .update(userEntitlements)
    .set({
      status: "canceled",
      webhookProcessedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(userEntitlements.stripeSubscriptionId, subscription.id));

  return { received: true };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.text();
    const signature = req.headers.get("stripe-signature");

    if (!signature || !WH_SECRET) {
      return NextResponse.json({ error: "Missing webhook signature or secret" }, { status: 400 });
    }

    const event = stripeClient.stripe.webhooks.constructEvent(body, signature, WH_SECRET);

    switch (event.type) {
      case "checkout.session.completed":
        await handleCheckoutCompleted(event);
        break;
      case "invoice.payment_succeeded":
      case "invoice.payment_failed":
        await handleInvoice(event);
        break;
      case "customer.subscription.updated":
        await handleSubscriptionUpdated(event);
        break;
      case "customer.subscription.deleted":
        await handleSubscriptionDeleted(event);
        break;
      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Webhook error:", errorForLog(error));
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
