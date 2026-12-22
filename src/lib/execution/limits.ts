import { checkRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";

// Per-user limits of code execution (sandbox routes and the run_code tool): one execution at a time, and a daily quota.

const DAY_MS = 86_400_000;
/**
 * Longer than an execution may last (MAX_EXECUTION_TIMEOUT_MS plus the start of the sandbox), so a running execution never loses its slot;
 * a slot that was not given back (instance stopped) frees itself after this long.
 */
const SLOT_MS = 60_000;

export function getDailyExecutionLimit(): number {
  const parsed = Number(process.env.SANDBOX_DAILY_EXECUTIONS ?? "50");
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 50;
}

export type LimitedExecution<T> =
  | { ok: true; result: T }
  | { ok: false; message: string; retryAfterSeconds: number };

/** Runs one execution within the user's limits. A refusal for concurrency uses no quota. */
export async function runWithExecutionLimits<T>(userId: string, run: () => Promise<T>): Promise<LimitedExecution<T>> {
  const slotKey = `sandbox:running:user:${userId}`;
  const slot = await checkRateLimit({ key: slotKey, max: 1, windowMs: SLOT_MS });
  if (!slot.allowed) {
    return {
      ok: false,
      message: "Another code execution is still running. Please retry when it finishes.",
      retryAfterSeconds: slot.retryAfterSeconds,
    };
  }

  try {
    const limit = getDailyExecutionLimit();
    const quota = await checkRateLimit({ key: `sandbox:daily:user:${userId}`, max: limit, windowMs: DAY_MS });
    if (!quota.allowed) {
      return {
        ok: false,
        message: `Daily code execution limit reached (${limit}/day).`,
        retryAfterSeconds: quota.retryAfterSeconds,
      };
    }
    return { ok: true, result: await run() };
  } finally {
    await releaseRateLimit(slotKey);
  }
}
