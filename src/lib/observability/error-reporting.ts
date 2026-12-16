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
 * the route, the error's name, a short redacted message and the Next.js digest. Reporting never
 * throws and never delays the response it reports on.
 */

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

const REDACTIONS: Array<[RegExp, string]> = [
  // connection strings with credentials
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi, "[credentials]@"],
  // e-mail addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // bearer tokens and common key prefixes (sk_, pk_, rk_, whsec_, ghp_, xox…)
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\b(?:sk|pk|rk|whsec|ghp|gho|ghs|xox[abprs])[-_][A-Za-z0-9_-]{8,}/g, "[secret]"],
  // query strings in URLs
  [/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, "$1?[query]"],
  // long opaque tokens (JWTs, hex or base64 blobs)
  [/\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/g, "[token]"],
  [/\b[A-Fa-f0-9]{32,}\b/g, "[hex]"],
];

/** Removes e-mails, secrets, credentials and query strings, and caps the length. */
export function redactErrorMessage(message: string): string {
  let out = message.replace(/[\u0000-\u001f\u007f]+/g, " ");
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  out = out.trim();
  return out.length > MAX_MESSAGE_LENGTH ? `${out.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : out;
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

function describeError(error: unknown): { name: string; message: string; digest?: string } {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: unknown }).digest;
    return {
      name: error.name || "Error",
      message: error.message || "",
      digest: typeof digest === "string" ? digest.slice(0, 64) : undefined,
    };
  }
  if (typeof error === "string") return { name: "Error", message: error };
  return { name: "UnknownError", message: "" };
}

export function buildServerErrorRecord(input: ServerErrorInput, now = new Date()): ServerErrorRecord {
  const { name, message, digest } = describeError(input.error);
  const route = normalizeRoute(input.route);
  const safeMessage = redactErrorMessage(message);
  // Numbers and ids change from one occurrence to the next; the fingerprint ignores them.
  const stable = safeMessage.replace(/\d+/g, "#").slice(0, 120);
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
  return guardedFetch(
    url,
    { method: "POST", headers: { "content-type": "application/json" }, body },
    { timeoutMs: ALERT_TIMEOUT_MS, maxBytes: 16 * 1024 },
  );
}

/**
 * Logs the error and, if configured, sends the alert. Never throws; the returned promise is only
 * awaited by tests.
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
  if (!shouldSendAlert(record.fingerprint, (options.now ?? new Date()).getTime())) return record;

  const text = formatAlertText(record);
  // `text` for Slack and most webhooks, `content` for Discord.
  const body = JSON.stringify({ text, content: text, error: record });
  try {
    await (options.sender ?? defaultSender)(webhookUrl, body);
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "server.error.alert_failed",
        reason: err instanceof Error ? err.name : "unknown",
      }),
    );
  }
  return record;
}
