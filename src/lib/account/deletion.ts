import { errorForLog } from "@/lib/observability/error-reporting";
import "server-only";
import type Stripe from "stripe";
import { APIError } from "better-auth/api";
import { ACCOUNT_DELETION_CODES } from "@/lib/account/deletion-messages";
import { trialUsedKey } from "@/lib/auth/trial-used";
import { deleteUserById, deleteVerificationsOfUser, getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { reportServerError } from "@/lib/observability/error-reporting";
import { deleteCountersOfUserQuery } from "@/lib/observability/rate-limit-postgres";
import { stripeClient } from "@/lib/stripe/client";

/**
 * A subscription that bills, or still can: not ended in Stripe, with no end planned. Wider than
 * isOpenStripeSubscription: an "incomplete" or "paused" one can become active after the deletion.
 */
export function willRenew(
  subscription: Pick<Stripe.Subscription, "status" | "cancel_at_period_end" | "cancel_at">,
): boolean {
  if (subscription.status === "canceled" || subscription.status === "incomplete_expired") return false;
  return !subscription.cancel_at_period_end && !subscription.cancel_at;
}

/** A customer saved with other Stripe keys, or deleted in Stripe, has nothing left to bill. */
function emptyWhenCustomerIsGone(error: unknown): { data: never[] } {
  if ((error as { code?: string } | null)?.code === "resource_missing") return { data: [] };
  throw error;
}

async function customerHasRenewingSubscription(customer: string): Promise<boolean> {
  const { data } = await stripeClient.stripe.subscriptions
    .list({ customer, status: "all", limit: 100 })
    .catch(emptyWhenCustomerIsGone);
  return data.some(willRenew);
}

/**
 * Closes the payment pages this account left open: paid after the deletion, one would start a
 * subscription without an account. Only the pages this account opened (checkout writes its id in
 * the metadata), since the customers below are found by e-mail alone. A page paid at this very moment
 * makes Stripe refuse: the deletion stops, and the next try finds the subscription.
 */
async function closeOpenPaymentPages(customerIds: Iterable<string>, userId: string): Promise<void> {
  for (const customer of customerIds) {
    const { data } = await stripeClient.stripe.checkout.sessions
      .list({ customer, status: "open", limit: 100 })
      .catch(emptyWhenCustomerIsGone);
    for (const session of data) {
      if (session.metadata?.userId === userId) await stripeClient.stripe.checkout.sessions.expire(session.id);
    }
  }
}

/**
 * Read in Stripe, not in the database: a payment or a cancellation made a moment ago is not in
 * the database until the webhook lands. The e-mail lookup finds what checkout looks at.
 *
 * "linked": on the customer stored for this account, which the billing portal opens. "unlinked":
 * on another customer with the same e-mail. The portal is not opened for that one: the e-mail of
 * an account is not verified, so it does not prove whose subscription it is.
 */
async function closePaymentPagesAndFindRenewingSubscription(user: { id: string; email: string }): Promise<"linked" | "unlinked" | null> {
  const storedCustomerId = (await getUserEntitlementByUserId(user.id))?.stripeCustomerId ?? null;

  // Without Stripe (local development), an account that never paid can still be deleted.
  if (!process.env.STRIPE_SECRET_KEY && !storedCustomerId) return null;

  const byEmail = await stripeClient.stripe.customers.list({ email: user.email, limit: 100 });
  const customerIds = new Set(byEmail.data.map(({ id }) => id));
  if (storedCustomerId) customerIds.add(storedCustomerId);

  // Before the subscriptions are read, so that a page paid in between is seen as a subscription.
  await closeOpenPaymentPages(customerIds, user.id);

  if (storedCustomerId && (await customerHasRenewingSubscription(storedCustomerId))) return "linked";
  for (const id of customerIds) {
    if (id !== storedCustomerId && (await customerHasRenewingSubscription(id))) return "unlinked";
  }
  return null;
}

/** Deleting the account does not stop a Stripe subscription: one that renews is cancelled first. */
async function assertNoRenewingSubscription(user: { id: string; email: string }): Promise<void> {
  let renewing: "linked" | "unlinked" | null;
  try {
    renewing = await closePaymentPagesAndFindRenewingSubscription(user);
  } catch (error) {
    console.error("Account deletion: subscription check failed:", errorForLog(error));
    throw new APIError("SERVICE_UNAVAILABLE", {
      code: ACCOUNT_DELETION_CODES.checkFailed,
      message: "Subscription check failed",
    });
  }
  if (renewing) {
    throw new APIError("CONFLICT", {
      code:
        renewing === "linked"
          ? ACCOUNT_DELETION_CODES.subscriptionActive
          : ACCOUNT_DELETION_CODES.subscriptionUnlinked,
      message: "Subscription still active",
    });
  }
}

/**
 * Two tables hold the user id without a foreign key: the email requests and the limit counters. The
 * account is already gone here, so a failure is reported and never shown; those rows expire by themselves.
 */
async function deleteWhatForeignKeysMiss(userId: string): Promise<void> {
  if (!userId) return;
  const results = await Promise.allSettled([deleteVerificationsOfUser(userId), deleteCountersOfUserQuery(userId)]);
  for (const result of results) {
    if (result.status === "rejected") {
      await reportServerError({ source: "api", route: "/api/auth/delete-user", error: result.reason });
    }
  }
}

/**
 * Better Auth's beforeDelete hook (src/lib/auth/server.ts): throwing stops the deletion.
 *
 * The user row is deleted here, in one statement: the foreign keys take the rest with it, or
 * nothing is deleted. Better Auth alone deletes the sessions, the sign-in methods, then the user in
 * separate statements (neon-http has no transaction): a failure in between would leave the data
 * with no way to sign in. After this hook it finds nothing left to delete and clears the cookies.
 */
export async function beforeAccountDeletion(user: { id: string; email: string }): Promise<void> {
  await assertNoRenewingSubscription(user);
  await deleteUserById(user.id, trialUsedKey(user.email));
  await deleteWhatForeignKeysMiss(user.id);
}
