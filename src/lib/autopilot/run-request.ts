import { readApiError } from "@/lib/autopilot/api-error";
import { NETWORK_ERROR_MESSAGE } from "@/lib/autopilot/status-change";
import { showSavedChatOnce } from "@/lib/chat/saved-chat-event";
import type { Translate } from "@/lib/i18n/translate";

/**
 * Runs a workflow now. Answers the run the server recorded, or the message to show. A run that saved
 * its result in a new chat also puts that chat in the sidebar, without a reload.
 */
export async function requestRunNow<T>(
  workflow: { id: string; name: string },
  t: Translate,
): Promise<{ run: T; savedInChat: boolean } | { error: string }> {
  const fallback = t('Could not run "{name}".', { name: workflow.name });
  try {
    const res = await fetch(`/api/autopilot/workflows/${workflow.id}/run`, { method: "POST" });
    if (!res.ok) return { error: await readApiError(res, fallback) };
    const { run, chatId } = (await res.json()) as { run?: T; chatId?: string | null };
    if (chatId) {
      void showSavedChatOnce(chatId, { current: false }, { isAuthenticated: true, updateTitle: () => {} });
    }
    return run ? { run, savedInChat: Boolean(chatId) } : { error: fallback };
  } catch {
    return { error: NETWORK_ERROR_MESSAGE };
  }
}
