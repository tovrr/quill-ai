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

/** The list with this chat: a new one comes first, a known one keeps its place and takes the title. */
export function withSavedChat<T extends SavedChat>(chats: T[], saved: SavedChat): (T | SavedChat)[] {
  if (!chats.some((chat) => chat.id === saved.id)) return [saved, ...chats];
  return chats.map((chat) => (chat.id === saved.id ? { ...chat, title: saved.title } : chat));
}
