export interface StripePrice {
  id: string;
  unit_amount: number;
  currency: "usd";
  recurring?: {
    interval: "month" | "year";
    interval_count: number;
  };
  product: {
    name: string;
    description?: string;
  };
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status: "active" | "past_due" | "canceled" | "unpaid" | "incomplete";
  current_period_end: number;
  current_period_start: number;
  items: {
    price: StripePrice;
  }[];
  cancel_at_period_end: boolean;
}

export interface StripeCustomer {
  id: string;
  email?: string;
  name?: string;
  metadata?: {
    userId: string;
  };
}

export interface StripeCheckoutSession {
  id: string;
  url?: string;
  mode: "payment" | "subscription";
  customer: string;
  subscription?: string;
  payment_intent?: string;
  line_items: Array<{
    price: string;
    quantity?: number;
  }>;
}

export interface PaymentIntent {
  id: string;
  client_secret: string;
  status:
    | "succeeded"
    | "requires_payment_method"
    | "requires_confirmation"
    | "requires_action"
    | "processing"
    | "canceled";
  amount: number;
  currency: string;
}

export const PLANS = {
  FREE: {
    id: "free",
    name: "Free",
    price: 0,
    features: [
      "Log of the actions of Claude Code and your chats, kept for 90 days",
      "Autopilot: 3 active workflows",
      "Fast mode",
      "80 messages a day",
      "Web search with cited sources (20 a day)",
      "Page, React and Next.js builder with live preview",
    ],
  },
  PRO: {
    id: "pro",
    name: "Pro",
    price: 14.99,
    features: [
      "Everything in Free",
      "Approve or deny the risky commands Nirlo recognises in Claude Code",
      "Stop Claude Code before its next action",
      "Autopilot: 10 active workflows",
      "Think and Pro modes",
      "Auto mode picks the right one for each message",
      "Higher daily limits (up to 120 messages in Pro mode)",
      "100 web searches a day",
      "Email support",
    ],
  },
  TEAM: {
    id: "team",
    name: "Team",
    price: 99,
    // Team grants the same access as Pro today (access-gates maps it to "pro"). The pricing page
    // shows it as "coming soon" without a checkout until team features exist.
    features: [
      "Everything in Pro",
      "Shared workspace for your team (coming soon)",
      "Billing for several seats (coming soon)",
    ],
  },
} as const;

/**
 * Whether Pro can be bought. While it is false, the checkout route refuses every purchase and
 * /pricing offers the free trial instead: Stripe still holds the old price. Set it to true only once
 * STRIPE_PRICE_ID_PRO is the price shown here (PLANS.PRO.price, in euros, VAT included). The trial,
 * the billing portal and the webhook do not read it.
 *
 * Before setting it to true: Settings then shows PLANS.PRO.price to every Pro subscriber. Someone who
 * subscribed at the old price would read a wrong amount, so either compare their stored stripePriceId
 * with the current price there, or move them to the new price in Stripe first.
 */
export const PRO_SALES_OPEN: boolean = false;

export type PlanType = keyof typeof PLANS;
export type PlanId = "free" | "trial" | "pro" | "team";

/** The price checkout sells. Team has none: it is not for sale yet. */
export function getProPriceId(): string | null {
  return process.env.STRIPE_PRICE_ID_PRO?.trim() || null;
}

/** Null for a price this app does not know: it must not open a paid plan. */
export function getPlanFromStripePriceId(priceId: string | null | undefined): "pro" | "team" | null {
  if (!priceId) return null;

  const pro = process.env.STRIPE_PRICE_ID_PRO?.trim();
  const team = process.env.STRIPE_PRICE_ID_TEAM?.trim();

  if (pro && priceId === pro) return "pro";
  if (team && priceId === team) return "team";

  return null;
}
