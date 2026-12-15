import { createHash, createHmac, timingSafeEqual } from "node:crypto";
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

// ─── Signature check before an answer is recorded ────────────────────────────────────────

/** The AI SDK's canonical JSON: object keys sorted, so equal values hash the same. */
function canonicalJSON(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value) ?? "undefined";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((element) => (element === undefined ? "null" : canonicalJSON(element))).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJSON(record[k])}`)
    .join(",")}}`;
}

function base64url(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signatureMatches(input: {
  key: Uint8Array;
  signature: string;
  approvalId: string;
  toolCallId: string;
  toolName: string;
  toolInput: unknown;
}): boolean {
  const digest = base64url(createHash("sha256").update(canonicalJSON(input.toolInput)).digest());
  let given: Buffer;
  try {
    given = Buffer.from(input.signature.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  } catch {
    return false;
  }
  const payloads = [
    JSON.stringify(["ai-sdk-tool-approval-v1", input.approvalId, input.toolCallId, input.toolName, digest]),
  ];
  // The SDK still accepts its older payload when no field holds a line break.
  if (![input.approvalId, input.toolCallId, input.toolName].some((field) => field.includes("\n"))) {
    payloads.push(`${input.approvalId}\n${input.toolCallId}\n${input.toolName}\n${digest}`);
  }
  return payloads.some((payload) => {
    const expected = createHmac("sha256", input.key).update(payload).digest();
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/**
 * Checks the answers carried by the last message against the approval requests this server
 * signed for this user's chat (the same HMAC as the AI SDK). Only answers to a signed request
 * may be recorded: an answer with no request, no signature or a wrong one is returned in
 * `invalid`, so it never uses up an approval id. Approved and denied answers are both checked.
 */
export function verifyApprovalAnswers(
  messages: readonly ModelMessage[],
  key: Uint8Array,
): { valid: Array<{ approvalId: string; approved: boolean }>; invalid: string[] } {
  const calls = new Map<string, { toolName: string; input: unknown }>();
  const requests = new Map<string, { toolCallId: string; signature?: string }>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "tool-call") calls.set(part.toolCallId, { toolName: part.toolName, input: part.input });
      if (part.type === "tool-approval-request") {
        const request = part as { approvalId: string; toolCallId: string; signature?: string };
        requests.set(request.approvalId, { toolCallId: request.toolCallId, signature: request.signature });
      }
    }
  }
  const valid: Array<{ approvalId: string; approved: boolean }> = [];
  const invalid: string[] = [];
  for (const answer of lastApprovalAnswers(messages)) {
    const request = requests.get(answer.approvalId);
    const call = request ? calls.get(request.toolCallId) : undefined;
    const ok =
      request?.signature != null &&
      call != null &&
      signatureMatches({
        key,
        signature: request.signature,
        approvalId: answer.approvalId,
        toolCallId: request.toolCallId,
        toolName: call.toolName,
        toolInput: call.input,
      });
    if (ok) valid.push(answer);
    else invalid.push(answer.approvalId);
  }
  return { valid, invalid };
}

/**
 * True when the answer streams plain text only (Apex or Hermes without code tools): that path
 * cannot show an approval card, so approval tools are left out of it.
 */
export function streamsTextOnly(provider: string, canRunCode: boolean): boolean {
  return (provider === "apex" || provider === "hermes") && !canRunCode;
}
