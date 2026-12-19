// What /settings shows, decided from the data it loaded. Kept out of the page so it can be tested.

type EntitlementForDisplay = {
  plan?: string | null;
  status?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
} | null | undefined;

/** The Stripe billing portal opens only for an account Stripe knows. */
export function canManageBilling(entitlement: EntitlementForDisplay): boolean {
  return Boolean(entitlement?.stripeCustomerId);
}

/**
 * "Cancel Subscription" only for a paid plan that has a Stripe subscription. A Free account, a
 * trial without a card or an already canceled plan has nothing to cancel.
 */
export function hasCancelableSubscription(entitlement: EntitlementForDisplay): boolean {
  if (!canManageBilling(entitlement) || !entitlement?.stripeSubscriptionId) return false;
  if (entitlement.plan !== "pro" && entitlement.plan !== "team") return false;
  return entitlement.status === "active" || entitlement.status === "past_due";
}

/**
 * A paid plan whose Stripe subscription ended: the row keeps its plan name but gives Free access,
 * so /settings shows no price and no next billing date.
 */
export function hasPaidSubscriptionEnded(plan: string | null | undefined, status: string | null | undefined): boolean {
  return (plan === "pro" || plan === "team") && status === "canceled";
}

/** Same rule as /api/github/status: without the GitHub App configured, nothing is connected. */
export function isGithubShownConnected(hasConnectionRow: boolean, githubAppConfigured: boolean): boolean {
  return hasConnectionRow && githubAppConfigured;
}
