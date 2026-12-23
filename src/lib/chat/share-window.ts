import { isConversationOpen } from "@/lib/chat/open-conversation";

const EVENT = "quill:share-chat";
const PARAM = "share";

/** Opens the share window on the conversation itself, which is loaded first when it is not on screen. */
export function openShareWindow(chatId: string): void {
  if (isConversationOpen(window.location, chatId)) {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: chatId }));
    return;
  }
  const url = new URL("/agent", window.location.origin);
  url.searchParams.set("chat", chatId);
  url.searchParams.set(PARAM, "1");
  window.location.assign(url.toString());
}

/** Calls `open` when the share window of this conversation is asked for from the sidebar. */
export function onShareWindow(chatId: string, open: () => void): () => void {
  const listener = (event: Event) => {
    if ((event as CustomEvent<string>).detail === chatId) open();
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/** True when the page was opened to share its conversation. */
export function isShareRequested(search: string): boolean {
  return new URLSearchParams(search).has(PARAM);
}

/** Removes the request from the address: a page loaded again does not open the window again. */
export function clearShareRequest(url: URL): boolean {
  if (!url.searchParams.has(PARAM)) return false;
  url.searchParams.delete(PARAM);
  return true;
}
