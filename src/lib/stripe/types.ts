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
      "Fast mode",
      "80 messages a day",
      "Web search with cited sources (20 a day)",
      "Page, React and Next.js builder with live preview",
      "7-day Pro trial, no card required",
      "Community support",
    ],
  },
  PRO: {
    id: "pro",
    name: "Pro",
    price: 29,
    features: [
      "Everything in Free",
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

export type PlanType = keyof typeof PLANS;
export type PlanId = "free" | "trial" | "pro" | "team";

export function getStripePriceId(plan: "pro" | "team"): string | null {
  if (plan === "pro") {
    return process.env.STRIPE_PRICE_ID_PRO?.trim() || null;
  }

  return process.env.STRIPE_PRICE_ID_TEAM?.trim() || null;
}

export function getPlanFromStripePriceId(priceId: string | null | undefined): "pro" | "team" | null {
  if (!priceId) return null;

  const pro = process.env.STRIPE_PRICE_ID_PRO?.trim();
  const team = process.env.STRIPE_PRICE_ID_TEAM?.trim();

  if (pro && priceId === pro) return "pro";
  if (team && priceId === team) return "team";

  return null;
}
