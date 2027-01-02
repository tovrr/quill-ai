import type { SavedChat } from "@/lib/chat/saved-chat-event";

// Opening a chat loads the page anew. The list on screen is handed to the next page, which shows it
// until the server has answered. It is written only on such a click and removed once the session is
// known, so that the titles do not stay in the browser.

const KEY = "quill_chat_list_handoff_v1";

export function handOffChatList(chats: SavedChat[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(chats.map(({ id, title }) => ({ id, title }))));
  } catch {
    // Without storage the next page waits for the server, as on a first visit.
  }
}

/** Leaves the list in place: the page can have two sidebars, one for the phone. */
export function readHandedOffChatList(): SavedChat[] {
  try {
    const chats: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(chats)) return [];
    return chats.filter((chat): chat is SavedChat => typeof chat?.id === "string" && typeof chat.title === "string");
  } catch {
    return [];
  }
}

export function clearHandedOffChatList(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
