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

/**
 * Puts the saved conversation on screen and gives the ids of its messages. Its first load may have
 * failed: once this one works, the error goes away and the title is shown. When it fails, it throws
 * and leaves the screen as it is.
 */
export async function showSavedConversation<T extends { id: string }>(
  chatId: string,
  screen: { clearError: () => void; setTitle: (title: string) => void; setMessages: (saved: T[]) => void },
): Promise<string[]> {
  const { title, messages } = await fetchSavedConversation<T>(chatId);
  screen.clearError();
  if (title) screen.setTitle(title);
  screen.setMessages(messages);
  return messages.map((message) => message.id);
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

/** True once the person said yes, and until the tool gives its result. */
export function wasJustApproved(messages: { parts: unknown[] }[]): boolean {
  return (messages.at(-1)?.parts ?? []).some((part) => {
    const { state, approval } = part as { state?: unknown; approval?: { approved?: unknown } };
    return state === "approval-responded" && approval?.approved === true;
  });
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
