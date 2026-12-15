/**
 * When the user answers a tool approval request, the turn goes on in a new request. That
 * request is counted toward the daily quota like any other (countUserMessagesToday counts
 * saved user messages), but it carries no new text: it is saved as this marker, which the
 * chat history leaves out. Counting every such request means a made-up or replayed answer
 * cannot buy a model turn outside the quota.
 */
export const APPROVAL_TURN_PART_TYPE = "data-quill-approval-turn";

export const APPROVAL_TURN_CONTENT = "[tool approval answer]";

export const APPROVAL_TURN_PARTS = [{ type: APPROVAL_TURN_PART_TYPE }];

/** True for the saved marker of an approval answer (parts as stored, string or parsed). */
export function isApprovalTurnMarker(partsJson: unknown): boolean {
  let parts = partsJson;
  if (typeof parts === "string") {
    try {
      parts = JSON.parse(parts);
    } catch {
      return false;
    }
  }
  return (
    Array.isArray(parts) &&
    parts.length === 1 &&
    typeof parts[0] === "object" &&
    parts[0] !== null &&
    (parts[0] as { type?: unknown }).type === APPROVAL_TURN_PART_TYPE
  );
}
