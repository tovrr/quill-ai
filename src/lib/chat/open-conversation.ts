/** The conversation open in the page is named by the `chat` parameter of /agent. */
export function isConversationOpen(location: { pathname: string; search: string }, chatId: string): boolean {
  return location.pathname === "/agent" && new URLSearchParams(location.search).get("chat") === chatId;
}

/** Shown when a saved conversation cannot be opened. */
export function conversationLoadErrorText(status: number): string {
  return status === 404
    ? "This conversation was not found. It may have been deleted."
    : "Failed to load this conversation. Refresh and try again.";
}

/** The saved title and messages of a conversation. Throws when they cannot be read, or without a message. */
export async function fetchSavedConversation<T extends { id: string }>(
  chatId: string,
): Promise<{ title: string | null; messages: T[] }> {
  const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Conversation request failed (${response.status})`);
  const { chat, messages } = (await response.json()) as { chat?: { title?: string | null }; messages?: T[] };
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("The conversation has no saved message");
  return { title: chat?.title?.trim() || null, messages };
}

/** The saved messages, then the answer on screen when it is not saved yet: being written, or stopped. */
export function withUnsavedAnswer<T extends { role: string }>(saved: T[], onScreen: T[]): T[] {
  const last = onScreen.at(-1);
  return last?.role === "assistant" && saved.at(-1)?.role === "user" ? [...saved, last] : saved;
}

/** True for an answer with a tool approval request that has no answer yet. */
export function waitsForApproval(message: { parts: unknown[] }): boolean {
  return message.parts.some((part) => (part as { state?: unknown }).state === "approval-requested");
}

/** Only the last message counts: a request followed by a new question was abandoned. */
export function hasPendingApproval(messages: { parts: unknown[] }[]): boolean {
  const last = messages.at(-1);
  return last !== undefined && waitsForApproval(last);
}

/**
 * True when a link to `href` must load the page anew: the chat page reads its address only once, so
 * a client-side move from `/agent?chat=…` to `/agent` would leave that conversation on screen.
 */
export function needsFullLoad(location: Pick<Location, "pathname" | "search">, href: string): boolean {
  return href === "/agent" && location.pathname === "/agent" && location.search !== "";
}

/** For the `onClick` of the navigation links. A click meant for a new tab or window is left alone. */
export function loadAnewIfNeeded(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "preventDefault">,
  href: string,
): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!needsFullLoad(window.location, href)) return;
  event.preventDefault();
  window.location.assign(href);
}
