import { readApiError } from "@/lib/autopilot/api-error";
import { NETWORK_ERROR_MESSAGE } from "@/lib/autopilot/status-change";
import type { Translate } from "@/lib/i18n/translate";

export type WorkflowFields = { name: string; prompt: string; cronExpression: string; timezone: string };

/** The fields the form can change, from a workflow of the list. */
export function editableFields({ name, prompt, cronExpression, timezone }: WorkflowFields): WorkflowFields {
  return { name, prompt, cronExpression, timezone };
}

/** The server saves a timezone it does not know as UTC, so the page refuses it first. */
export function isKnownTimezone(timezone: string): boolean {
  if (!timezone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone.trim() });
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves the edited fields of a workflow. Its status, its mode and its approval stay as they are; the
 * server moves the next run when the schedule changed. Answers the workflow as saved, or the message
 * to show.
 */
export async function saveWorkflowEdit<T extends { id: string } & WorkflowFields>(
  workflow: T,
  fields: WorkflowFields,
  t: Translate,
): Promise<{ workflow: T } | { error: string }> {
  // Only a changed one: an older browser may not know the name already saved.
  if (fields.timezone !== workflow.timezone && !isKnownTimezone(fields.timezone)) return { error: "Invalid payload" };
  try {
    const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editableFields(fields)),
    });
    // The same text as the creation of a workflow, whichever field was refused.
    if (res.status === 400) return { error: "Invalid payload" };
    if (!res.ok) {
      return { error: await readApiError(res, t('Could not update "{name}". Please try again.', { name: workflow.name })) };
    }
    return { workflow: ((await res.json()) as { workflow: T }).workflow };
  } catch {
    return { error: NETWORK_ERROR_MESSAGE };
  }
}
