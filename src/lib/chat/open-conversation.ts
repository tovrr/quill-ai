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
