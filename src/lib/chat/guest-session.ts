// The one conversation the browser keeps for a visitor without an account: /agent opens it again.

export const GUEST_SESSION_KEY = "quill_guest_active_session_v1";
export const GUEST_CHAT_TITLE_PREFIX = "quill_guest_chat_title_v1:";

/**
 * For "New chat": the conversation goes as the page closes, after the last save an answer still
 * being written can make. `open` loads the new page.
 */
export function leaveGuestChat(open: () => void): void {
  window.addEventListener(
    "pagehide",
    () => {
      try {
        const { chatId } = JSON.parse(localStorage.getItem(GUEST_SESSION_KEY) ?? "{}") as { chatId?: unknown };
        localStorage.removeItem(GUEST_SESSION_KEY);
        if (typeof chatId === "string") localStorage.removeItem(GUEST_CHAT_TITLE_PREFIX + chatId);
      } catch {
        // Ignore storage failures
      }
    },
    { once: true },
  );
  open();
}
