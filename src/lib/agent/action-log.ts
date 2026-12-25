/**
 * The agent action log: one row per action an agent takes for a user (table
 * "agent_action_log", src/db/schema.ts).
 *
 * - A tool call, in the chat or in an Autopilot run, is written as "requested" before the
 *   tool runs, then updated to "executed" or "failed" with its duration.
 * - An answer to a tool approval is written as "approved" or "denied".
 * - An audit event (src/lib/data/audit-log.ts) is written as "executed".
 * - An action of Claude Code, reported by its Nirlo plugin once it is finished
 *   (src/lib/agent/external-actions.ts), is written as "executed" or "failed".
 *
 * Every write is best effort: a failed write never stops a tool, and it is reported on the
 * console by its error name only. Arguments and errors are masked before they are stored, and
 * nothing here prints a tool's arguments or result.
 */

import type { ModelMessage, ToolSet } from "ai";
import { maskCommand } from "@/lib/agent/command-secrets";
import { redactCommand, redactErrorMessage } from "@/lib/observability/error-reporting";

export type ActionSource = "chat" | "autopilot" | "audit" | "claude-code";
export type ActionStatus = "requested" | "approved" | "denied" | "executed" | "failed";

export type NewActionRow = {
  userId: string;
  source: ActionSource;
  chatId?: string | null;
  workflowId?: string | null;
  requestId?: string | null;
  action: string;
  risk?: string | null;
  status: ActionStatus;
  argsMasked?: unknown;
  error?: string | null;
  durationMs?: number | null;
  costUsd?: number | null;
};

export type ActionRowPatch = Pick<NewActionRow, "status"> &
  Partial<Pick<NewActionRow, "error" | "durationMs" | "costUsd">>;

export type ActionLogRow = Required<Omit<NewActionRow, "argsMasked">> & {
  id: string;
  argsMasked: unknown;
  createdAt: Date;
  updatedAt: Date;
};

/** Where rows are written. The default writes to the database; tests pass their own. */
export type ActionLogStore = {
  insert(row: NewActionRow): Promise<string | null>;
  update(id: string, patch: ActionRowPatch): Promise<void>;
};

/** Who and what the tool calls of one request belong to. */
export type ActionLogScope = {
  source: "chat" | "autopilot";
  chatId?: string;
  workflowId?: string;
  requestId?: string;
  store?: ActionLogStore;
};

/** The id /api/chat gives a request without a session: it has no user row to log against. */
const GUEST_USER_ID = "guest";

// ─── Masking ─────────────────────────────────────────────────────────────────────────────

/** A stored string is cut to this many characters after masking. */
export const MAX_ARG_STRING_LENGTH = 200;
const MAX_DEPTH = 4;
const MAX_ITEMS = 20;
// Whether a key names a secret. The key is split into words (camelCase, `-`, `_`, `.`, spaces).
// - A word that always names a secret, anywhere in the key: `password`, `pass`, `passphrase`,
//   `secret(s)`, `credential(s)`, `cookie(s)`, `authorization`, `apikey`… (`passwordConfirmation`,
//   `secretKey`, `clientSecret`), and `privatekey`, `accesskey`, `accesstoken`, `authtoken`,
//   `refreshtoken` written as one lowercase word. Whole words only, so `passage` is kept.
// - `token(s)` and `key(s)`: when they are the last word, except a count such as `maxTokens`.
const SECRET_WORDS = new Set([
  "password",
  "passwords",
  "passwd",
  "pwd",
  "pass",
  "passphrase",
  "passcode",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "cookie",
  "cookies",
  "authorization",
  "apikey",
  "apikeys",
  "bearer",
  "jwt",
  // The same names written as one lowercase word, which keyWords cannot split.
  "privatekey",
  "privatekeys",
  "accesskey",
  "accesskeys",
  "accesstoken",
  "accesstokens",
  "authtoken",
  "authtokens",
  "refreshtoken",
  "refreshtokens",
]);
const LAST_WORD_SECRETS = new Set(["token", "tokens", "key", "keys"]);
// `maxTokens`, `inputTokens`, `sortKey`…: counts and settings, not secrets.
const NOT_SECRET_BEFORE_LAST = new Set([
  "max",
  "min",
  "num",
  "total",
  "input",
  "output",
  "prompt",
  "completion",
  "reasoning",
  "cached",
  "sort",
  "group",
  "partition",
  "primary",
  "foreign",
  "cache",
  "idempotency",
  "dedupe",
  "row",
  "map",
]);

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSecretKey(key: string): boolean {
  const words = keyWords(key);
  if (words.length === 0) return false;
  if (words.some((word) => SECRET_WORDS.has(word))) return true;
  const last = words[words.length - 1];
  if (!LAST_WORD_SECRETS.has(last)) return false;
  const before = words.length > 1 ? words[words.length - 2] : "";
  return !NOT_SECRET_BEFORE_LAST.has(before);
}

function maskString(value: string): string {
  return cutString(redactErrorMessage(value));
}

function cutString(masked: string): string {
  return masked.length > MAX_ARG_STRING_LENGTH ? `${masked.slice(0, MAX_ARG_STRING_LENGTH - 1)}…` : masked;
}

/**
 * A copy of a tool's arguments that is safe to store: secrets, e-mail addresses, credentials
 * and query strings are masked, a key that names a secret has its value replaced, strings are
 * cut short, and deep or long structures are truncated.
 */
export function maskArgs(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return maskString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item) => maskArgs(item, depth + 1));
    if (value.length > MAX_ITEMS) items.push(`[+${value.length - MAX_ITEMS} more]`);
    return items;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [key, item] of entries.slice(0, MAX_ITEMS)) {
      if (isSecretKey(key)) out[key] = "[redacted]";
      else out[key] = key === "command" && typeof item === "string" ? cutString(maskWholeCommand(item)) : maskArgs(item, depth + 1);
    }
    if (entries.length > MAX_ITEMS) out["[truncated]"] = `[+${entries.length - MAX_ITEMS} more]`;
    return out;
  }
  return null;
}

/** A command with its secrets masked, whole: its owner reads it before they approve it. */
export function maskWholeCommand(command: string): string {
  return redactCommand(maskCommand(command, isSecretKey));
}

/** A stored error: its masked message, or its name when it has none. */
export function maskError(error: unknown): string {
  if (error instanceof Error) return maskString(error.message || error.name);
  if (typeof error === "string") return maskString(error);
  return "Unknown error";
}

// ─── Store ───────────────────────────────────────────────────────────────────────────────

function reportWriteFailure(error: unknown): void {
  // The name only: a database error message can quote the values it was given.
  const name = error instanceof Error ? error.name : "unknown";
  console.warn(JSON.stringify({ event: "agent_action_log.write_failed", error: name }));
}

/** Writes to the "agent_action_log" table. Loaded lazily so the tool registry stays light. */
export const databaseActionLogStore: ActionLogStore = {
  async insert(row) {
    // No database configured (local runs, tests): nothing to write to.
    if (!process.env.DATABASE_URL) return null;
    const [{ db }, { agentActionLogs }] = await Promise.all([import("@/db"), import("@/db/schema")]);
    const [inserted] = await db
      .insert(agentActionLogs)
      .values({ ...row, argsMasked: row.argsMasked ?? null })
      .returning({ id: agentActionLogs.id });
    return inserted?.id ?? null;
  },
  async update(id, patch) {
    if (!process.env.DATABASE_URL) return;
    const [{ db }, { agentActionLogs }, { eq }] = await Promise.all([
      import("@/db"),
      import("@/db/schema"),
      import("drizzle-orm"),
    ]);
    await db
      .update(agentActionLogs)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(agentActionLogs.id, id));
  },
};

/** The arguments of a row. The lines an agent outside Nirlo asked about are commands. */
function maskRowArgs({ source, argsMasked }: NewActionRow): unknown {
  const lines = source === "claude-code" && (argsMasked as { lines?: unknown } | null | undefined)?.lines;
  if (!Array.isArray(lines)) return maskArgs(argsMasked);
  return { lines: lines.slice(0, MAX_ITEMS).map((line) => cutString(maskWholeCommand(String(line)))) };
}

/** Inserts a row and returns its id; null when nothing was written. Never throws. */
export async function recordAction(row: NewActionRow, store: ActionLogStore = databaseActionLogStore): Promise<string | null> {
  if (!row.userId || row.userId === GUEST_USER_ID) return null;
  try {
    return await store.insert({ ...row, argsMasked: maskRowArgs(row), error: row.error ?? null });
  } catch (error) {
    reportWriteFailure(error);
    return null;
  }
}

/** Updates a row written by recordAction. Never throws. */
export async function updateAction(
  id: string | null,
  patch: ActionRowPatch,
  store: ActionLogStore = databaseActionLogStore,
): Promise<void> {
  if (!id) return;
  try {
    await store.update(id, patch);
  } catch (error) {
    reportWriteFailure(error);
  }
}

// ─── Tool wrapper ────────────────────────────────────────────────────────────────────────

/**
 * Runs one tool call and logs it: a "requested" row before it runs, then "executed" or "failed".
 * Its result and error are passed on unchanged. For a tool the server runs itself, outside the
 * tool set given to the model; withActionLog covers the others.
 */
export async function logToolCall<T>(
  call: { userId: string; action: string; risk?: string; args: unknown },
  scope: ActionLogScope,
  run: () => T | Promise<T>,
): Promise<T> {
  const store = scope.store ?? databaseActionLogStore;
  const id = await recordAction(
    {
      userId: call.userId,
      source: scope.source,
      chatId: scope.chatId ?? null,
      workflowId: scope.workflowId ?? null,
      requestId: scope.requestId ?? null,
      action: call.action,
      risk: call.risk ?? null,
      status: "requested",
      argsMasked: call.args,
    },
    store,
  );
  // Taken after the "requested" row is written: the duration is the tool's own time.
  const started = Date.now();
  try {
    const result = await run();
    await updateAction(id, { status: "executed", durationMs: Date.now() - started }, store);
    return result;
  } catch (error) {
    await updateAction(id, { status: "failed", durationMs: Date.now() - started, error: maskError(error) }, store);
    throw error;
  }
}

type Executable = { execute?: (input: unknown, options: unknown) => unknown };

/**
 * Wraps each tool so that every call is logged: a "requested" row before the tool runs, then
 * "executed" or "failed". The tool's result and error are passed on unchanged. A tool with no
 * `execute` (none today) is left as it is.
 */
export function withActionLog(
  tools: ToolSet,
  owner: { userId: string; risks: Record<string, string> },
  scope: ActionLogScope,
): ToolSet {
  if (!owner.userId || owner.userId === GUEST_USER_ID) return tools;
  const wrapped: ToolSet = {};
  for (const [name, original] of Object.entries(tools)) {
    const execute = (original as Executable).execute;
    if (!execute) {
      wrapped[name] = original;
      continue;
    }
    wrapped[name] = {
      ...original,
      execute: (input: unknown, options: unknown) =>
        logToolCall({ userId: owner.userId, action: name, risk: owner.risks[name], args: input }, scope, () => execute(input, options)),
    } as ToolSet[string];
  }
  return wrapped;
}

// ─── Approval answers ────────────────────────────────────────────────────────────────────

/** The tool each approval request of the conversation was for, by approval id. */
export function approvalToolNames(messages: readonly ModelMessage[]): Map<string, string> {
  const callTool = new Map<string, string>();
  const names = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "tool-call") callTool.set(part.toolCallId, part.toolName);
      if (part.type === "tool-approval-request") {
        const request = part as { approvalId: string; toolCallId: string };
        const toolName = callTool.get(request.toolCallId);
        if (toolName) names.set(request.approvalId, toolName);
      }
    }
  }
  return names;
}

/**
 * Logs the user's answers to approval requests, once they are recorded: one "approved" or
 * "denied" row each. Never throws.
 */
export async function recordApprovalAnswers(
  input: {
    userId: string;
    chatId: string;
    requestId?: string;
    answers: ReadonlyArray<{ approvalId: string; approved: boolean }>;
    messages: readonly ModelMessage[];
  },
  store: ActionLogStore = databaseActionLogStore,
): Promise<void> {
  if (input.answers.length === 0) return;
  const names = approvalToolNames(input.messages);
  await Promise.all(
    input.answers.map((answer) =>
      recordAction(
        {
          userId: input.userId,
          source: "chat",
          chatId: input.chatId,
          requestId: input.requestId ?? null,
          action: names.get(answer.approvalId) ?? "unknown_tool",
          status: answer.approved ? "approved" : "denied",
        },
        store,
      ),
    ),
  );
}

// ─── CSV export ──────────────────────────────────────────────────────────────────────────

export const ACTION_LOG_CSV_COLUMNS = [
  "createdAt",
  "source",
  "action",
  "risk",
  "status",
  "durationMs",
  "costUsd",
  "chatId",
  "workflowId",
  "arguments",
  "error",
] as const;

/** A CSV cell: quoted, and a leading = + - @ is neutralised so a spreadsheet runs no formula. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function actionLogToCsv(rows: readonly ActionLogRow[]): string {
  const lines = [ACTION_LOG_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.createdAt,
        row.source,
        row.action,
        row.risk,
        row.status,
        row.durationMs,
        row.costUsd,
        row.chatId,
        row.workflowId,
        row.argsMasked,
        row.error,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
