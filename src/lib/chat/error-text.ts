/**
 * The text of a chat error to show. The AI SDK puts the whole response body in the message, so a
 * refusal of /api/chat arrives as `{"error":"..."}`: only its text is shown.
 */
export function chatErrorText(message: string): string {
  const text = message.trim();
  if (!text.startsWith("{")) return text;
  try {
    const { error } = JSON.parse(text) as { error?: unknown };
    return typeof error === "string" && error.trim() ? error.trim() : text;
  } catch {
    return text;
  }
}
