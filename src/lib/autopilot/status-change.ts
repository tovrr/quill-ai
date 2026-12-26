import { readApiError } from "@/lib/autopilot/api-error";
import type { Translate } from "@/lib/i18n/translate";

export const NETWORK_ERROR_MESSAGE = "Network error. Please try again.";

/** Pauses or resumes a workflow. Answers the message to show when it did not happen, or null. */
export async function sendWorkflowStatus(
  workflow: { id: string; name: string },
  status: "active" | "paused",
  t: Translate,
): Promise<string | null> {
  try {
    const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) return null;
    return await readApiError(res, t('Could not update "{name}". Please try again.', { name: workflow.name }));
  } catch {
    return NETWORK_ERROR_MESSAGE;
  }
}
