import { sql, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";
import { redactErrorMessage } from "@/lib/observability/error-reporting";
import { isProviderOnlyReadinessFailure } from "@/lib/observability/readiness";
import { db } from "@/db";
import {
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
  withRequestHeaders,
} from "@/lib/observability/logging";

type CheckStatus = "ok" | "degraded" | "down";

type DependencyCheck = {
  name: "database" | "auth" | "provider";
  status: CheckStatus;
  durationMs: number;
  details?: string;
  /** Redacted error text, for the server log only. */
  cause?: string;
  degradedModeHint?: string;
};

const DEFAULT_CHECK_TIMEOUT_MS = 1500;
const DEFAULT_PROVIDER_PROBE_CACHE_MS = 30_000;

type ProviderProbeSnapshot = {
  googleProbe: { ok: boolean; status?: number } | null;
  openrouterProbe: { ok: boolean; status?: number } | null;
  measuredAt: number;
};

/** An OpenRouter endpoint that requires the key, so a rejected key is seen. */
const OPENROUTER_KEY_PROBE_URL = "https://openrouter.ai/api/v1/key";

const providerProbeCache = new Map<string, { expiresAt: number; snapshot: ProviderProbeSnapshot }>();

function getCheckTimeoutMs(): number {
  const parsed = Number(process.env.HEALTH_CHECK_TIMEOUT_MS ?? String(DEFAULT_CHECK_TIMEOUT_MS));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CHECK_TIMEOUT_MS;
}

function getProviderProbeCacheMs(): number {
  const parsed = Number(process.env.HEALTH_PROVIDER_PROBE_CACHE_MS ?? String(DEFAULT_PROVIDER_PROBE_CACHE_MS));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_PROVIDER_PROBE_CACHE_MS;
}

async function withTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

/**
 * Two tries: a sleeping Neon database can need more than one timeout to wake up, and a failure
 * here answers 503, which sets off the uptime alert.
 */
async function queryWithRetry(query: SQL, timeoutMs: number): Promise<void> {
  await withTimeout(db.execute(query), timeoutMs).catch(() => withTimeout(db.execute(query), timeoutMs));
}

/**
 * Why a check query failed. Drizzle's own message only repeats the query; the reason (refused
 * password, quota, DNS) is in the errors it wraps, under `cause` or Neon's `sourceError`.
 */
function describeDbFailure(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current.message && !current.message.startsWith("Failed query")) messages.push(current.message);
    current = current.cause ?? (current as Error & { sourceError?: unknown }).sourceError;
  }
  return redactErrorMessage(messages.join(" < ") || "unknown error");
}

async function runDbCheck(): Promise<DependencyCheck> {
  const startedAt = Date.now();
  const timeoutMs = getCheckTimeoutMs();

  try {
    await queryWithRetry(sql`select 1`, timeoutMs);
    return {
      name: "database",
      status: "ok",
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    return {
      name: "database",
      status: "down",
      durationMs: Date.now() - startedAt,
      details: "db_unreachable_or_timeout",
      cause: describeDbFailure(error),
    };
  }
}

async function runAuthCheck(): Promise<DependencyCheck> {
  const startedAt = Date.now();
  const timeoutMs = getCheckTimeoutMs();
  const hasSecret = Boolean(process.env.BETTER_AUTH_SECRET);
  const hasUrl = Boolean(process.env.BETTER_AUTH_URL);

  if (!hasSecret || !hasUrl) {
    return {
      name: "auth",
      status: "down",
      durationMs: Date.now() - startedAt,
      details: "missing_auth_env",
      degradedModeHint: "Sign-in and session restoration are unavailable until Better Auth env vars are restored.",
    };
  }

  try {
    new URL(process.env.BETTER_AUTH_URL as string);
  } catch {
    return {
      name: "auth",
      status: "down",
      durationMs: Date.now() - startedAt,
      details: "invalid_auth_url",
      degradedModeHint: "Sign-in cannot initialize until BETTER_AUTH_URL is a valid absolute URL.",
    };
  }

  try {
    await queryWithRetry(sql`select 1 from "session" limit 1`, timeoutMs);
    return {
      name: "auth",
      status: "ok",
      durationMs: Date.now() - startedAt,
      details: "auth_env_and_session_table_ok",
    };
  } catch (error) {
    return {
      name: "auth",
      status: "down",
      durationMs: Date.now() - startedAt,
      details: "session_store_unreachable_or_timeout",
      cause: describeDbFailure(error),
      degradedModeHint: "Sign-in may load but session creation and validation are unavailable until the auth store recovers.",
    };
  }
}

async function probeUrl(input: {
  url: string;
  headers?: HeadersInit;
}): Promise<{ ok: boolean; status?: number }> {
  const timeoutMs = getCheckTimeoutMs();

  try {
    const response = await withTimeout(
      fetch(input.url, {
        method: "GET",
        headers: input.headers,
        cache: "no-store",
      }),
      timeoutMs
    );

    return {
      ok: response.ok,
      status: response.status,
    };
  } catch {
    return { ok: false };
  }
}

async function runProviderCheck(): Promise<DependencyCheck> {
  const startedAt = Date.now();
  const googleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;

  if (!googleKey && !openrouterKey) {
    return {
      name: "provider",
      status: "down",
      durationMs: Date.now() - startedAt,
      details: "missing_provider_env",
      degradedModeHint: "Chat and image generation are unavailable until at least one model provider is configured.",
    };
  }

  const cacheKey = `${Boolean(googleKey)}:${Boolean(openrouterKey)}`;
  const now = Date.now();
  const cacheTtl = getProviderProbeCacheMs();
  const cached = providerProbeCache.get(cacheKey);

  let googleProbe: { ok: boolean; status?: number } | null;
  let openrouterProbe: { ok: boolean; status?: number } | null;

  if (cached && cached.expiresAt > now) {
    googleProbe = cached.snapshot.googleProbe;
    openrouterProbe = cached.snapshot.openrouterProbe;
  } else {
    [googleProbe, openrouterProbe] = await Promise.all([
      googleKey
        ? probeUrl({
            url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(googleKey)}&pageSize=1`,
          })
        : Promise.resolve(null),
      openrouterKey
        ? probeUrl({
            // /models answers 200 without a valid key; /key needs one and answers 401 otherwise.
            url: OPENROUTER_KEY_PROBE_URL,
            headers: {
              Authorization: `Bearer ${openrouterKey}`,
            },
          })
        : Promise.resolve(null),
    ]);

    providerProbeCache.set(cacheKey, {
      expiresAt: now + cacheTtl,
      snapshot: {
        googleProbe,
        openrouterProbe,
        measuredAt: now,
      },
    });
  }

  if (googleProbe?.ok) {
    if (openrouterKey && !openrouterProbe?.ok) {
      return {
        name: "provider",
        status: "degraded",
        durationMs: Date.now() - startedAt,
        details: `google_reachable_openrouter_probe_failed_${openrouterProbe?.status ?? "unknown"}`,
        degradedModeHint: "Core Google-backed chat and image generation work, but fast-mode free routing will fall back away from OpenRouter until it recovers.",
      };
    }

    return {
      name: "provider",
      status: "ok",
      durationMs: Date.now() - startedAt,
      details: openrouterProbe?.ok ? "google_and_openrouter_reachable" : "google_reachable",
    };
  }

  if (openrouterProbe?.ok) {
    return {
      name: "provider",
      status: "degraded",
      durationMs: Date.now() - startedAt,
      details: `google_probe_failed_${googleProbe?.status ?? "unknown"}_openrouter_reachable`,
      degradedModeHint: "Fast-mode text chat can continue through OpenRouter, but Google-backed thinking, advanced, vision, and image generation are unavailable.",
    };
  }

  return {
    name: "provider",
    status: "down",
    durationMs: Date.now() - startedAt,
    details: `provider_probes_failed_google_${googleProbe?.status ?? "unknown"}_openrouter_${openrouterProbe?.status ?? "unknown"}`,
    degradedModeHint: "No model provider is currently reachable, so chat and image generation requests will fail.",
  };
}

function summarize(checks: DependencyCheck[]): CheckStatus {
  if (checks.some((check) => check.status === "down")) return "down";
  return checks.some((check) => check.status === "degraded") ? "degraded" : "ok";
}

/**
 * - `/api/health`: 503 when the database is down, 200 otherwise. The address an uptime monitor watches.
 * - `/api/health?readiness=1`: 503 as soon as one check is not ok, sign-in and model provider included.
 * - `/api/health?liveness=1`: 200 as long as the server answers, without any check (CI has no database).
 *
 * The address is public: the answer holds a status only. What failed, and why, goes to the server log.
 */
export async function GET(req: Request) {
  const context = createApiRequestContext(req, "/api/health");
  logApiStart(context);
  const params = new URL(req.url).searchParams;

  let checks: DependencyCheck[];
  if (params.get("readiness") === "1") {
    checks = await Promise.all([runDbCheck(), runAuthCheck(), runProviderCheck()]);
  } else if (params.get("liveness") === "1") {
    checks = [];
  } else {
    checks = [await runDbCheck()];
  }

  const status = summarize(checks);
  const statusCode = status === "ok" ? 200 : 503;
  const response = NextResponse.json(
    { status, readinessStatus: status, checkedAt: new Date().toISOString() },
    { status: statusCode, headers: { "Cache-Control": "no-store" } },
  );

  const failing = checks.filter((check) => check.status !== "ok");
  if (failing.length > 0) {
    console.warn(JSON.stringify({ event: "health.check.failed", requestId: context.requestId, checks: failing }));
  }

  logApiCompletion(context, {
    status: statusCode,
    error: status === "ok" ? undefined : `health_${status}`,
    // Only a provider outage is expected; a database or auth failure is ours and is reported.
    expected: isProviderOnlyReadinessFailure(checks),
  });

  return withRequestHeaders(response, context.requestId);
}
