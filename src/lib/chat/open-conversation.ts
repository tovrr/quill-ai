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
