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

export type SessionRead = { data: { user?: unknown } | null; error: unknown };

const SESSION_WAIT_MS = 2_000;

/**
 * "New chat" of the sidebar. The guest conversation goes only when the server answered that there is
 * no session: an account can have one it could not import yet, so a failed or slow read removes nothing.
 */
export async function openNewChat(read: Promise<SessionRead> | null, open: () => void): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SESSION_WAIT_MS);
  });
  const session = await Promise.race([read, late]).catch(() => null);
  clearTimeout(timer);
  if (session && !session.error && !session.data?.user) leaveGuestChat(open);
  else open();
}

const GUEST_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type StoredSession = { chatId: string; messages: unknown[]; updatedAt: number };

/** The conversation as the browser keeps it, or null. One older than a day is removed. */
export function readStoredGuestSession(): StoredSession | null {
  try {
    const session = JSON.parse(localStorage.getItem(GUEST_SESSION_KEY) ?? "null") as Partial<StoredSession> | null;
    if (!session?.chatId || !Array.isArray(session.messages) || !session.updatedAt) return null;
    if (Date.now() - session.updatedAt > GUEST_SESSION_MAX_AGE_MS) {
      localStorage.removeItem(GUEST_SESSION_KEY);
      return null;
    }
    return session as StoredSession;
  } catch {
    return null;
  }
}

export function hasGuestConversation(): boolean {
  return (readStoredGuestSession()?.messages.length ?? 0) > 0;
}

/** Replaces the visitor's conversation. Throws when the browser keeps nothing. */
export function startGuestConversation(request: string, answer: string): void {
  const message = (role: "user" | "assistant", text: string) => ({ id: crypto.randomUUID(), role, parts: [{ type: "text", text }] });
  const replaced = readStoredGuestSession();
  localStorage.setItem(
    GUEST_SESSION_KEY,
    JSON.stringify({
      chatId: crypto.randomUUID(),
      messages: [message("user", request), message("assistant", answer)],
      selectedMode: "auto",
      updatedAt: Date.now(),
    }),
  );
  if (replaced) localStorage.removeItem(GUEST_CHAT_TITLE_PREFIX + replaced.chatId);
}
