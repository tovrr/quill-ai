import { UNNAMED_CHAT_TITLE } from "@/lib/chat/chat-title";
import { fetchSavedConversation } from "@/lib/chat/open-conversation";

const EVENT = "quill:saved-chat";

export type SavedChat = { id: string; title: string };

/** Tells the sidebar that this chat was just saved, or renamed, so its list follows without a reload. */
export function announceSavedChat(chat: SavedChat): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: chat }));
}

/** Calls `show` each time a chat is saved or renamed on the page. */
export function onSavedChat(show: (chat: SavedChat) => void): () => void {
  const listener = (event: Event) => show((event as CustomEvent<SavedChat>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/**
 * Shows the title of a chat the server has just saved, in the header and the sidebar: neither reads
 * the list again on its own. `isListed` is true once the sidebar has the chat, so it is read once;
 * after a failed read, the next answer tries again. Guests have no saved chat.
 */
export async function showSavedChatOnce(
  chatId: string,
  isListed: { current: boolean },
  screen: { isAuthenticated: boolean; updateTitle: (update: (shown: string) => string) => void },
): Promise<void> {
  if (!screen.isAuthenticated || isListed.current) return;
  isListed.current = true;
  let isRenamed = false;
  const stopListening = onSavedChat((chat) => {
    if (chat.id === chatId) isRenamed = true;
  });
  try {
    const { title } = await fetchSavedConversation(chatId);
    // A name saved during the read is newer than the one just read, and the sidebar already has it.
    if (!title || isRenamed) return;
    // A title the person is typing, or has just saved, stays.
    screen.updateTitle((shown) => (shown === UNNAMED_CHAT_TITLE ? title : shown));
    announceSavedChat({ id: chatId, title });
  } catch {
    isListed.current = false;
  } finally {
    stopListening();
  }
}

/** The list with this chat: a new one comes first, a known one keeps its place and takes the title. */
export function withSavedChat<T extends SavedChat>(chats: T[], saved: SavedChat): (T | SavedChat)[] {
  if (!chats.some((chat) => chat.id === saved.id)) return [saved, ...chats];
  return chats.map((chat) => (chat.id === saved.id ? { ...chat, title: saved.title } : chat));
}
