// What /settings shows, decided from the data it loaded. Kept out of the page so it can be tested.

type EntitlementForDisplay = {
  plan?: string | null;
  status?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
} | null | undefined;

/**
 * The Stripe billing portal, only for an account that has, or had, something to bill. A customer id
 * alone is not enough: some rows still hold one that Stripe does not know, from its test mode.
 */
export function canManageBilling(entitlement: EntitlementForDisplay): boolean {
  if (!entitlement?.stripeCustomerId) return false;
  return Boolean(entitlement.stripeSubscriptionId) || entitlement.plan === "pro" || entitlement.plan === "team";
}

/**
 * The date of the period, the payment method and the billing email, only for a plan paid in Stripe.
 * The free trial of Pro has no card and is never charged.
 */
export function showsBillingDetails(entitlement: EntitlementForDisplay): boolean {
  return canManageBilling(entitlement) && (entitlement?.plan === "pro" || entitlement?.plan === "team");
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
 * so /settings shows no price and no end of period.
 */
export function hasPaidSubscriptionEnded(plan: string | null | undefined, status: string | null | undefined): boolean {
  return (plan === "pro" || plan === "team") && status === "canceled";
}

/** No plan that Stripe bills, or could still bill: never paid, a trial, or a subscription that ended. */
export function hasNothingToPay(entitlement: EntitlementForDisplay): boolean {
  return !showsBillingDetails(entitlement) || hasPaidSubscriptionEnded(entitlement?.plan, entitlement?.status);
}

/**
 * The one rule for Settings and /api/github/status: the GitHub App is configured
 * and the saved token still works. Once it has expired, "Connect GitHub" shows
 * again, and renews the connection.
 */
export function isGithubShownConnected(
  connection: { accessTokenExpiresAt: Date | null } | null | undefined,
  githubAppConfigured: boolean,
): boolean {
  const expiresAt = connection?.accessTokenExpiresAt;
  return githubAppConfigured && Boolean(expiresAt && expiresAt.getTime() > Date.now());
}
