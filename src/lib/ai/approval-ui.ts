import type { UIMessage } from "ai";

/**
 * When the request that carried the user's approval answers fails (the server refused the
 * approval, the network dropped...), those answers stay "approval-responded" on the client.
 * The chat would then send a tool call with no result on the next message, and the turn
 * would stay stuck. This marks them as denied, so the history stays valid and nothing is
 * resent on its own (a denied call is a finished call).
 */
export const APPROVAL_NOT_RUN_REASON = "The approval was not accepted, so the tool did not run.";

/** After Stop, the tool may have run on the server without its result reaching the browser. */
export const APPROVAL_STOPPED_REASON =
  "The user stopped the answer before the result of this tool call arrived. The tool may have run.";

export function denyUnfinishedApprovals(messages: UIMessage[], reason = APPROVAL_NOT_RUN_REASON): UIMessage[] {
  const lastIndex = messages.length - 1;
  const last = messages[lastIndex];
  if (!last || last.role !== "assistant") return messages;

  let changed = false;
  const parts = last.parts.map((part) => {
    const candidate = part as { state?: unknown; approval?: { id: string; approved?: boolean; reason?: string } };
    if (candidate.state !== "approval-responded" || !candidate.approval) return part;
    changed = true;
    return {
      ...part,
      state: "output-denied",
      approval: { ...candidate.approval, approved: false, reason },
    } as typeof part;
  });
  if (!changed) return messages;
  return [...messages.slice(0, lastIndex), { ...last, parts }];
}
