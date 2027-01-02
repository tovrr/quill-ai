import type { SavedChat } from "@/lib/chat/saved-chat-event";

// Opening a chat loads the page anew. The list on screen is handed to the next page, which shows it
// until the server has answered. It is written only on such a click and removed once the session is
// known, so that the titles do not stay in the browser. A page left before that leaves it behind:
// past its short life it is removed, not shown.

const KEY = "quill_chat_list_handoff_v1";
const LIFE_MS = 10_000;

/** True once this page has handed its list over: from then on the list belongs to the next page. */
let isHandedOver = false;

export type HandedOffChatList = { userId: string; chats: SavedChat[] };

/** `userId` is the account of these chats. Without it the next page could not check it: nothing is handed over. */
export function handOffChatList(userId: string | null, chats: SavedChat[]): void {
  if (!userId) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), userId, chats: chats.map(({ id, title }) => ({ id, title })) }));
    isHandedOver = true;
  } catch {
    // Without storage the next page waits for the server, as on a first visit.
  }
}

/** Leaves the list in place: the page can have two sidebars, one for the phone. */
export function readHandedOffChatList(): HandedOffChatList | null {
  try {
    const { at, userId, chats } = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    if (typeof at !== "number" || Math.abs(Date.now() - at) > LIFE_MS) {
      clearHandedOffChatList();
      return null;
    }
    if (typeof userId !== "string" || !Array.isArray(chats)) return null;
    return {
      userId,
      chats: chats.filter((chat): chat is SavedChat => typeof chat?.id === "string" && typeof chat.title === "string"),
    };
  } catch {
    return null;
  }
}

/** The chats to keep on screen once the session is known: none when they are not those of `userId`. */
export function chatsOfAccount<T>(chats: T[], ownerId: string | null, userId: string): T[] {
  return ownerId === userId ? chats : [];
}

/**
 * Once this page knows the session, the list it received has served. Not the one it has handed over
 * since: this page lives on until the next one answers, and the next one needs that list.
 */
export function clearReceivedChatList(): void {
  if (!isHandedOver) clearHandedOffChatList();
}

/** Removes the list whoever it is for, as on a sign-out. */
export function clearHandedOffChatList(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
