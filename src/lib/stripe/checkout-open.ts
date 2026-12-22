/**
 * Whether new paid subscriptions can be started. Closed until the owner opens sales.
 * To reopen: set this to true. It drives both the pricing page and /api/stripe/checkout.
 * The billing portal, cancellations and the webhook do not depend on it.
 */
export const CHECKOUT_OPEN: boolean = false;
