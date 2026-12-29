/**
 * Server error reporting.
 *
 * Every unexpected server error (an uncaught error seen by Next.js `onRequestError`, or an API
 * route that answers 5xx through `logApiCompletion`) becomes:
 *
 * 1. one structured `console.error` line (`event: "server.error"`), easy to filter in the Vercel
 *    logs, and
 * 2. when `ERROR_ALERT_WEBHOOK_URL` is set, one short POST to that webhook (Slack, Discord, n8n…),
 *    at most once per distinct error every `ALERT_DEDUPE_MS`, and at most `ALERT_MAX_PER_HOUR`
 *    alerts an hour.
 *
 * The record holds no request body, no query string, no headers, no user id and no stack: only
 * the route, the error's name, a short redacted message and the Next.js digest. A database error
 * ("Failed query: … params: …") is reported without its query or its parameters, which can hold
 * a user's chat text or ids.
 *
 * Reporting never throws. API routes schedule it with `after()` so it does not delay the response;
 * for an uncaught error, Next.js awaits `onRequestError`, so the alert can add up to
 * `ALERT_TIMEOUT_MS` plus a DNS lookup there.
 *
 * The dedupe window and the hourly cap are kept in memory, per server instance: on Vercel each
 * running function instance has its own count, so the real total can be higher.
 */

import { maskQuotedCommand, maskQuotedText } from "@/lib/agent/command-secrets";

export type ServerErrorSource = "request" | "api";

export type ServerErrorInput = {
  source: ServerErrorSource;
  /** Route or path; any query string is dropped. */
  route: string;
  method?: string;
  status?: number;
  /** Next.js route kind for request errors: render, route, action or proxy. */
  routeType?: string;
  requestId?: string;
  error: unknown;
};

export type ServerErrorRecord = {
  event: "server.error";
  source: ServerErrorSource;
  route: string;
  method?: string;
  status?: number;
  routeType?: string;
  requestId?: string;
  name: string;
  message: string;
  digest?: string;
  fingerprint: string;
  at: string;
};

const MAX_MESSAGE_LENGTH = 300;
export const ALERT_DEDUPE_MS = 10 * 60 * 1000;
export const ALERT_MAX_PER_HOUR = 20;
const ALERT_TIMEOUT_MS = 3_000;

// Every quantifier is bounded and the message is cut to MAX_SCAN_LENGTH before these run, so a
// huge message (a user can make one, e.g. a long file URL in "Failed to download <url>") cannot
// stall the event loop.

/** What hides the rest of a message. In a command, maskQuotedText stops at the end of the quotes. */
const PROSE_REDACTIONS: Array<[RegExp, string]> = [
  // Drizzle query errors end with "params: <values>", which can be a user's text or ids
  [/\bparams:[\s\S]*$/i, "params: [redacted]"],
  // AI SDK validation and JSON parse errors quote the model's or the body's text after
  // "Value:" or "Text:"
  [/\b(Value|Text):[\s\S]*$/, "$1: [redacted]"],
  // Cookie headers
  [/\b((?:set-)?cookie)\s{0,8}:[^\n]{0,2048}/gi, "$1: [redacted]"],
];

const REDACTIONS: Array<[RegExp, string]> = [
  // JSON-quoted secrets, the usual shape of an upstream error body (snake_case and camelCase)
  [
    /("(?:pass|pwd|jwt|password|passwd|secret|token|access_?token|refresh_?token|id_?token|api_?key|x-api-key|client_?secret|authorization|cookie)"\s{0,8}:\s{0,8})"(?:[^"\\]|\\.){0,2048}"/gi,
    '$1"[redacted]"',
  ],
  // the same inside a quoted string: \"password\":\"…\"
  [
    /(\\"[\w-]{0,40}(?:pass|pwd|jwt|password|passwd|secret|token|api_?key|authorization|cookie)\\"\s{0,8}:\s{0,8})\\"(?:[^"\\]|\\[^"]){0,2048}(?:\\"|$)/gi,
    '$1\\"[redacted]\\"',
  ],
  // API key headers
  [/\b(x-api-key|api-key)\s{0,8}:\s{0,8}\S{1,512}/gi, "$1: [redacted]"],
  // connection strings with credentials, up to the last "@" of the authority
  // (redis://:pw@host, postgres://user:p@ss@host)
  [/\b([a-z][a-z0-9+.-]{0,30}):\/\/[^\s/?#]{0,512}@/gi, "$1://[credentials]@"],
  // e-mail addresses
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g, "[email]"],
  // bearer and basic credentials, and common key prefixes (sk_, whsec_, ghp_, ghr_, gsk_, npg_, qak_, …)
  [/\b(Bearer|Basic)\s{1,8}[A-Za-z0-9._~+/=-]{1,2048}/gi, "$1 [redacted]"],
  [/\b(?:github_pat|sk|pk|rk|whsec|ghp|gho|ghs|ghu|ghr|gsk|npg|qak|xox[abprs])[-_][A-Za-z0-9_-]{8,256}/g, "[secret]"],
  // Google OAuth access tokens and client secrets, AWS access key ids (long-term and temporary)
  [/\bya29\.[A-Za-z0-9._-]{8,2048}/g, "[secret]"],
  [/\bGOCSPX-[A-Za-z0-9_-]{8,256}/g, "[secret]"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[secret]"],
  // Google API keys
  [/\bAIza[0-9A-Za-z_-]{20,256}/g, "[secret]"],
  // password=…, token: …, api_key=… pairs, also with a prefix (DATABASE_PASSWORD=, session_token=)
  [
    /\b([A-Za-z0-9_]{0,40}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret))(\s{0,8}[=:]\s{0,8})("[^"]{0,512}"|'[^']{0,512}'|[^\s&,;]{1,512})/gi,
    "$1$2[redacted]",
  ],
  // the same names as command options (--token …, --db-password …)
  [
    /(\s--?[A-Za-z0-9-]{0,40}?(?:password|passwd|secret|token|api-?key|access-?key|auth))\s{1,8}("[^"]{0,512}"|'[^']{0,512}'|[^\s-]\S{0,511})/gi,
    "$1 [redacted]",
  ],
  // query strings in URLs
  [/(https?:\/\/[^\s?#]{1,2048})\?[^\s#]{0,4096}/gi, "$1?[query]"],
  // long opaque tokens (JWTs, hex or base64 blobs)
  // (bounded by MAX_SCAN_LENGTH, so a payload of any length is caught)
  [/\beyJ[A-Za-z0-9_-]{2,2000}\.[A-Za-z0-9_-]{2,2000}(?:\.[A-Za-z0-9_-]{0,2000})?/g, "[token]"],
  [/\b[A-Za-z0-9_-]{20,2000}\.[A-Za-z0-9_-]{20,2000}\.[A-Za-z0-9_-]{10,2000}\b/g, "[token]"],
  [/(?<![A-Za-z0-9])[A-Fa-f0-9]{32,2000}(?![A-Za-z0-9])/g, "[hex]"],
];

/** Only this much of a message is scanned; the rest is dropped before any pattern runs. */
export const MAX_SCAN_LENGTH = 2000;

/** Removes e-mails, secrets, credentials and query strings, and caps the length. */
export function redactErrorMessage(message: string): string {
  const out = redactText(message);
  return out.length > MAX_MESSAGE_LENGTH ? `${out.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : out;
}

/** The same for a command, not cut to the length of a message: its owner reads all of it. */
export function redactCommand(command: string): string {
  // On several lines, a header can stand in a text without quotes (`<<EOF`): the rest is hidden.
  return redactText(command, command.includes("\n") ? hideProse : maskQuotedText);
}

const hideProse = (text: string) => PROSE_REDACTIONS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);

function redactText(text: string, hideRest = hideProse): string {
  let out = text.slice(0, MAX_SCAN_LENGTH).replace(/[\u0000-\u001f\u007f]+/g, " ");
  out = hideRest(maskQuotedCommand(out));
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  return out.trim();
}

/** Keeps the path only: no query string, no fragment, no origin. */
export function normalizeRoute(route: string): string {
  const raw = route || "/";
  let path = raw;
  try {
    path = new URL(raw, "http://local").pathname;
  } catch {
    path = raw.split(/[?#]/)[0] ?? "/";
  }
  return path.length > 200 ? path.slice(0, 200) : path;
}

// Not anchored: "Error: Failed query: …" must lose its SQL text too.
const FAILED_QUERY = /\bFailed query\b/i;

/** A database error keeps only its cause's name and SQL state code, never the query or values. */
function describeFailedQuery(cause: unknown): string {
  if (!(cause instanceof Error)) return "Failed query (details removed)";
  const code = (cause as Error & { code?: unknown }).code;
  const safeCode = typeof code === "string" && /^[A-Za-z0-9_]{1,10}$/.test(code) ? ` ${code}` : "";
  return `Failed query (cause: ${cause.name || "Error"}${safeCode})`;
}

function describeError(error: unknown): { name: string; message: string; digest?: string } {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: unknown }).digest;
    const isQuery = FAILED_QUERY.test(error.message || "");
    return {
      name: isQuery ? "DrizzleQueryError" : error.name || "Error",
      message: isQuery ? describeFailedQuery(error.cause) : error.message || "",
      digest: typeof digest === "string" ? digest.slice(0, 64) : undefined,
    };
  }
  if (typeof error === "string") {
    return FAILED_QUERY.test(error)
      ? { name: "DrizzleQueryError", message: "Failed query (details removed)" }
      : { name: "Error", message: error };
  }
  return { name: "UnknownError", message: "" };
}

/**
 * An error as one line that may go to a log: its name and its redacted message. Use it for every
 * error a server log gets.
 */
export function errorForLog(error: unknown): string {
  const { name, message } = describeError(error);
  return message ? `${name}: ${redactErrorMessage(message)}` : name;
}

/** The same for a text that is an error code or an error's message. */
export function errorTextForLog(text: string): string {
  return redactErrorMessage(describeError(text).message);
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// A run of 12+ id characters that holds at least three digits (nanoid, cuid, base64 ids); a
// name with one or two digits, such as user_2fa_enabled, is kept.
const MIXED_ID = /\b(?=(?:[A-Za-z_-]{0,64}\d){3})[A-Za-z0-9_-]{12,64}\b/g;

// A model name, dated or versioned (gpt-4o-2024-08-06, claude-3-5-sonnet-20241022,
// gemini-2.5-flash-preview-05-20), also with the version glued to the family name (qwen3-8b,
// llama3.1-70b, gemma2-9b-it): two models must not share one fingerprint.
const MODEL_NAME =
  /\b(?:gpt|o[1-9]|claude|gemini|gemma|llama|mistral|mixtral|ministral|codestral|deepseek|qwen|grok|kimi|glm)(?:\d+(?:\.\d+)?)?[-.:][A-Za-z0-9._:-]{1,80}/gi;
// Private-use characters stand in for the kept model names while ids and numbers are replaced.
const PLACEHOLDER = /[\uE000-\uF8FF]/g;

/** The message with ids and numbers replaced by "#" (model names kept), cut to 120 characters. */
export function fingerprintText(message: string): string {
  const models: string[] = [];
  const masked = message
    .replace(PLACEHOLDER, "")
    .replace(MODEL_NAME, (name) => String.fromCharCode(0xe000 + models.push(name) - 1));
  return masked
    .replace(UUID, "#")
    .replace(MIXED_ID, "#")
    .replace(/\d+/g, "#")
    .replace(PLACEHOLDER, (ch) => models[ch.charCodeAt(0) - 0xe000] ?? "")
    .slice(0, 120);
}

export function buildServerErrorRecord(input: ServerErrorInput, now = new Date()): ServerErrorRecord {
  const { name, message, digest } = describeError(input.error);
  const route = normalizeRoute(input.route);
  const safeMessage = redactErrorMessage(message);
  // Numbers and ids (UUIDs, nanoid/cuid-like ids) change from one occurrence to the next; the
  // fingerprint ignores them, so one bug gives one fingerprint.
  const stable = fingerprintText(safeMessage);
  return {
    event: "server.error",
    source: input.source,
    route,
    method: input.method?.toUpperCase().slice(0, 10),
    status: input.status,
    routeType: input.routeType,
    requestId: input.requestId?.slice(0, 80),
    name: name.slice(0, 80),
    message: safeMessage,
    digest,
    fingerprint: `${input.source}|${route}|${name}|${stable}`,
    at: now.toISOString(),
  };
}

type AlertState = { lastSent: Map<string, number>; sentTimes: number[] };

const store = globalThis as typeof globalThis & { __nirloErrorAlerts__?: AlertState };

function alertState(): AlertState {
  store.__nirloErrorAlerts__ ??= { lastSent: new Map(), sentTimes: [] };
  return store.__nirloErrorAlerts__;
}

/** Test hook: forgets which alerts were sent. */
export function resetErrorAlertState(): void {
  store.__nirloErrorAlerts__ = { lastSent: new Map(), sentTimes: [] };
}

/** Decides whether this record may be sent now, and records it when it may. */
export function shouldSendAlert(fingerprint: string, nowMs = Date.now()): boolean {
  const state = alertState();
  state.sentTimes = state.sentTimes.filter((t) => nowMs - t < 60 * 60 * 1000);
  const last = state.lastSent.get(fingerprint);
  if (last !== undefined && nowMs - last < ALERT_DEDUPE_MS) return false;
  if (state.sentTimes.length >= ALERT_MAX_PER_HOUR) return false;
  state.lastSent.set(fingerprint, nowMs);
  state.sentTimes.push(nowMs);
  if (state.lastSent.size > 500) {
    for (const [key, at] of state.lastSent) if (nowMs - at >= ALERT_DEDUPE_MS) state.lastSent.delete(key);
  }
  return true;
}

export const ALERT_RETRY_DELAY_MS = 60 * 1000;

/**
 * After a failed delivery, lets the same error retry after `ALERT_RETRY_DELAY_MS` instead of the
 * full dedupe window. The hourly slot stays used, so a failing webhook cannot be hammered.
 */
export function deferAlertRetry(fingerprint: string, sentAtMs: number): void {
  const state = alertState();
  if (state.lastSent.get(fingerprint) === sentAtMs) {
    state.lastSent.set(fingerprint, sentAtMs - ALERT_DEDUPE_MS + ALERT_RETRY_DELAY_MS);
  }
}

/** The webhook answered, but not with a 2xx status. */
export class AlertDeliveryFailed extends Error {
  constructor(public readonly status: number) {
    super(`webhook answered ${status}`);
    this.name = "AlertDeliveryFailed";
  }
}

/** One line of text, readable in Slack, Discord or an n8n workflow. */
export function formatAlertText(record: ServerErrorRecord): string {
  const where = [record.method, record.route].filter(Boolean).join(" ");
  const status = record.status ? ` (${record.status})` : "";
  const detail = record.message ? `: ${record.message}` : "";
  const digest = record.digest ? ` [digest ${record.digest}]` : "";
  return `Nirlo server error on ${where}${status} — ${record.name}${detail}${digest}`;
}

type Sender = (url: string, body: string) => Promise<unknown>;

async function defaultSender(url: string, body: string): Promise<unknown> {
  // The URL guard resolves DNS, which needs Node.js; skip the alert elsewhere.
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { guardedFetch } = await import("@/lib/extensions/mcp-url-guard");
  const res = await guardedFetch(
    url,
    { method: "POST", headers: { "content-type": "application/json" }, body },
    { timeoutMs: ALERT_TIMEOUT_MS, maxBytes: 16 * 1024 },
  );
  if (!res.ok) throw new AlertDeliveryFailed(res.status);
  return res;
}

function failureReason(err: unknown): { reason: string; code?: string; status?: number } {
  if (err instanceof AlertDeliveryFailed) return { reason: err.name, status: err.status };
  if (err instanceof Error) {
    const code = (err as Error & { code?: unknown }).code;
    return { reason: err.name, code: typeof code === "string" ? code.slice(0, 60) : undefined };
  }
  return { reason: "unknown" };
}

/**
 * Logs the error and, if configured, sends the alert. Never throws. `onRequestError` awaits
 * it; API routes run it through `after()`.
 */
export async function reportServerError(
  input: ServerErrorInput,
  options: { sender?: Sender; webhookUrl?: string; now?: Date } = {},
): Promise<ServerErrorRecord | null> {
  let record: ServerErrorRecord;
  try {
    record = buildServerErrorRecord(input, options.now);
    console.error(JSON.stringify(record));
  } catch {
    return null;
  }

  const webhookUrl = (options.webhookUrl ?? process.env.ERROR_ALERT_WEBHOOK_URL ?? "").trim();
  if (!webhookUrl) return record;
  const sentAt = (options.now ?? new Date()).getTime();
  if (!shouldSendAlert(record.fingerprint, sentAt)) return record;

  const text = formatAlertText(record);
  // `text` for Slack and most webhooks, `content` for Discord; Discord must not ping anyone.
  const body = JSON.stringify({ text, content: text, allowed_mentions: { parse: [] }, error: record });
  try {
    await (options.sender ?? defaultSender)(webhookUrl, body);
  } catch (err) {
    deferAlertRetry(record.fingerprint, sentAt);
    console.warn(JSON.stringify({ event: "server.error.alert_failed", ...failureReason(err) }));
  }
  return record;
}
