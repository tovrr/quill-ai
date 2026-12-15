import { createHmac } from "node:crypto";
import type { ModelMessage, ToolApprovalStatus } from "ai";
import type { ToolSpec } from "./registry";

/**
 * Tool approvals: a tool registered with `approval: "required"` does not run on its own. The
 * model's call stops at an approval request; the user answers Approve or Deny in the chat, and
 * the client sends the answer back with the conversation (AI SDK `toolApproval`).
 *
 * Approval requests are HMAC-signed by the SDK with a key derived here for one user and one
 * chat: a request signed for someone else's chat, or forged by the client, fails the check
 * before any tool runs. The key is set on every chat request, so a client cannot hand the
 * server an approval for a tool that never asked for one either.
 */

const KEY_LABEL = "quill-tool-approval-v1";

/** The master secret: TOOL_APPROVAL_SECRET, else the auth secret. Null when neither is set. */
function readMasterSecret(): string | null {
  const dedicated = process.env.TOOL_APPROVAL_SECRET?.trim();
  if (dedicated) return dedicated;
  const auth = process.env.BETTER_AUTH_SECRET?.trim();
  return auth ? auth : null;
}

/**
 * The key that signs and checks approval requests for this user's chat, or null when the
 * server has no secret to derive it from.
 */
export function getToolApprovalKey(userId: string, chatId: string): Uint8Array | null {
  const master = readMasterSecret();
  if (!master) return null;
  const digest = createHmac("sha256", master).update(`${KEY_LABEL}\n${userId}\n${chatId}`).digest();
  return new Uint8Array(digest);
}

/** Whether approvals can be offered at all on this server. */
export function toolApprovalsAvailable(): boolean {
  return readMasterSecret() !== null;
}

/** `toolApproval` for streamText: every registered tool that needs an approval asks the user. */
export function buildToolApprovalConfig(specs: readonly ToolSpec[]): Record<string, ToolApprovalStatus> {
  const config: Record<string, ToolApprovalStatus> = {};
  for (const spec of specs) {
    if (spec.approval === "required") config[spec.name] = "user-approval";
  }
  return config;
}

/** True when any message carries an answer to an approval request. */
export function containsApprovalResponse(messages: readonly ModelMessage[]): boolean {
  return messages.some(
    (message) =>
      message.role === "tool" &&
      typeof message.content !== "string" &&
      message.content.some((part) => part.type === "tool-approval-response"),
  );
}

/** At most this many answers in one request; more is refused. */
export const MAX_APPROVAL_ANSWERS = 20;

/** The user's answers carried by the last message, in order (empty when there are none). */
export function lastApprovalAnswers(
  messages: readonly ModelMessage[],
): Array<{ approvalId: string; approved: boolean }> {
  const last = messages.at(-1);
  if (!last || last.role !== "tool" || typeof last.content === "string") return [];
  const answers: Array<{ approvalId: string; approved: boolean }> = [];
  for (const part of last.content) {
    if (part.type === "tool-approval-response") answers.push({ approvalId: part.approvalId, approved: part.approved });
  }
  return answers;
}

export const TOOL_APPROVAL_ALREADY_ANSWERED_MESSAGE =
  "This tool approval was already answered, so nothing ran again. Ask again to get a new approval request.";

/** True when the conversation ends with the user's answer to at least one approval request. */
export function endsWithApprovalResponse(messages: readonly ModelMessage[]): boolean {
  const last = messages.at(-1);
  if (!last || last.role !== "tool" || typeof last.content === "string") return false;
  return last.content.some((part) => part.type === "tool-approval-response");
}

const APPROVAL_ERROR_NAMES = new Set([
  "AI_InvalidToolApprovalSignatureError",
  "AI_InvalidToolApprovalError",
  "AI_ToolCallNotFoundForApprovalError",
]);

export const TOOL_APPROVAL_REFUSED_MESSAGE =
  "This tool approval is not valid for this chat, so nothing ran. Ask again to get a new approval request.";

/** The message the user sees when the SDK refuses an approval; null for any other error. */
export function toolApprovalErrorMessage(error: unknown): string | null {
  return error instanceof Error && APPROVAL_ERROR_NAMES.has(error.name) ? TOOL_APPROVAL_REFUSED_MESSAGE : null;
}
