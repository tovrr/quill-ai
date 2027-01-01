/** The one conversation of a visitor without an account, kept in their browser. Read by src/app/agent/page.tsx. */
export const GUEST_SESSION_KEY = "quill_guest_active_session_v1";

export function hasGuestConversation(): boolean {
  try {
    const session = JSON.parse(localStorage.getItem(GUEST_SESSION_KEY) ?? "null") as { messages?: unknown } | null;
    return Array.isArray(session?.messages) && session.messages.length > 0;
  } catch {
    return false;
  }
}

/** Replaces the visitor's conversation. Throws when the browser keeps nothing. */
export function startGuestConversation(request: string, answer: string): void {
  const message = (role: "user" | "assistant", text: string) => ({ id: crypto.randomUUID(), role, parts: [{ type: "text", text }] });
  localStorage.setItem(
    GUEST_SESSION_KEY,
    JSON.stringify({
      chatId: crypto.randomUUID(),
      messages: [message("user", request), message("assistant", answer)],
      selectedMode: "auto",
      updatedAt: Date.now(),
    }),
  );
}
