import { detectResearchIntent } from "@/lib/chat/research-intent";
import { translate, type Message, type Translate } from "@/lib/i18n/translate";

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
export function formatSearchesLeft(quota: WebSearchQuota | null, t: Translate = (text, values) => translate(null, text, values)): string | null {
  if (!quota) return null;
  if (quota.remaining <= 0) return t("No searches left today");
  return t(quota.remaining === 1 ? "{n} search left today" : "{n} searches left today", { n: quota.remaining });
}

export const WEB_SEARCH_OFFER_TEXT = {
  title: "Search the web?",
  search: "Search",
  skip: "Answer without searching",
  noneLeft: "No searches left today, back tomorrow.",
  upgrade: "See plans",
} as const satisfies Record<string, Message>;

/** The message held by the "Search the web?" card, tied to the chat it was typed in. */
export type PendingSearchOffer = {
  text: string;
  chatId: string;
  /** Set for a regenerate: the user message the answer is regenerated from. */
  regenerateFromMessageId?: string;
};

export type SearchOfferEvent =
  | { type: "hold"; text: string; chatId: string; regenerateFromMessageId?: string }
  | { type: "send" }
  | { type: "answer" };

/**
 * State of the card. A new research message replaces the held one; any message
 * sent (from the composer or from the card) closes it.
 */
export function nextSearchOffer(
  _current: PendingSearchOffer | null,
  event: SearchOfferEvent,
): PendingSearchOffer | null {
  if (event.type !== "hold") return null;
  const { text, chatId, regenerateFromMessageId } = event;
  return regenerateFromMessageId ? { text, chatId, regenerateFromMessageId } : { text, chatId };
}

/** The card shown in a chat: only the one held in that same chat. */
export function searchOfferForChat(offer: PendingSearchOffer | null, chatId: string): PendingSearchOffer | null {
  return offer && offer.chatId === chatId ? offer : null;
}

/** What "Regenerate" sends again: the last user message, its text and the history before it. */
export function regenerateTarget<M extends { id: string; role: string }>(
  messages: M[],
  textOf: (message: M) => string | null | undefined,
): { messageId: string; text: string; keep: M[] } | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.role !== "user") continue;
    const text = textOf(message)?.trim();
    return text ? { messageId: message.id, text, keep: messages.slice(0, i) } : null;
  }
  return null;
}

/**
 * The history kept when a regenerate held by the card is answered: everything before
 * the regenerated message. Unchanged when that message is gone, so nothing else is cut.
 */
export function messagesBeforeRegenerate<M extends { id: string }>(messages: M[], messageId: string): M[] {
  const index = messages.findIndex((message) => message.id === messageId);
  return index === -1 ? messages : messages.slice(0, index);
}
