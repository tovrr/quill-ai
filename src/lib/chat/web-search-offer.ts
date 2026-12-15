import { detectResearchIntent } from "@/lib/chat/research-intent";

// Client-side decision for the "Search the web?" card. A free account whose message asks for
// current facts is asked before a search is used; the server never searches on its own for
// a free account (route.ts), so skipping the card cannot spend a search either.

export type WebSearchQuota = {
  limit: number;
  remaining: number;
  resetsInSeconds?: number;
};

export type WebSearchOfferInput = {
  text: string;
  signedIn: boolean;
  searchAvailable: boolean;
  paid: boolean;
  webSearchOn: boolean;
  buildRequest: boolean;
  hasFiles?: boolean;
  quota: WebSearchQuota | null;
};

export function shouldOfferWebSearch(input: WebSearchOfferInput): boolean {
  if (!input.signedIn || !input.searchAvailable) return false;
  // Paid accounts search directly; with the button on, the user already chose.
  if (input.paid || input.webSearchOn) return false;
  if (input.buildRequest || input.hasFiles) return false;
  // At 0 the toggle says so; the message is answered without search.
  if (input.quota && input.quota.remaining <= 0) return false;
  return detectResearchIntent(input.text);
}

/** "3 searches left today" (null when the count is unknown). */
export function formatSearchesLeft(quota: WebSearchQuota | null): string | null {
  if (!quota) return null;
  if (quota.remaining <= 0) return "No searches left today";
  return `${quota.remaining} search${quota.remaining === 1 ? "" : "es"} left today`;
}

export const WEB_SEARCH_OFFER_TEXT = {
  title: "Search the web?",
  search: "Search",
  skip: "Answer without searching",
  noneLeft: "No searches left today, back tomorrow.",
  upgrade: "Upgrade",
} as const;
