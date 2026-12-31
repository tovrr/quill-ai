import { checkRateLimit, peekRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";

// Per-user limits of the sandboxes: one at a time and a daily quota, counted apart for code
// execution (sandbox routes and the run_code tool) and for live previews.

const DAY_MS = 86_400_000;

/** A daily limit from the environment; anything that is not a number from 0 up is the default. */
function dailyLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim() || fallback);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

export const getDailyExecutionLimit = () => dailyLimit(process.env.SANDBOX_DAILY_EXECUTIONS, 50);
/** Free accounts have fewer previews, never more than the others. */
export function getDailyPreviewLimit(hasPaidAccess: boolean): number {
  const all = dailyLimit(process.env.SANDBOX_DAILY_PREVIEWS, 20);
  return hasPaidAccess ? all : Math.min(all, dailyLimit(process.env.SANDBOX_DAILY_PREVIEWS_FREE, 5));
}

export type LimitedExecution<T> =
  | { ok: true; result: T }
  | { ok: false; message: string; retryAfterSeconds: number };

type Limits = {
  slotKey: string;
  /**
   * Longer than the work may last, so that work in progress never loses its slot. A slot that
   * was not given back (instance stopped) frees itself after this long.
   */
  slotMs: number;
  busyMessage: string;
  quotaKey: string;
  limit: number;
  quotaMessage: string;
};

/** Runs the work within the user's limits. A refusal for concurrency uses no quota. */
async function runWithLimits<T>(limits: Limits, run: () => Promise<T>): Promise<LimitedExecution<T>> {
  const slot = await checkRateLimit({ key: limits.slotKey, max: 1, windowMs: limits.slotMs });
  if (!slot.allowed) {
    return { ok: false, message: limits.busyMessage, retryAfterSeconds: slot.retryAfterSeconds };
  }

  try {
    const quota = await checkRateLimit({ key: limits.quotaKey, max: limits.limit, windowMs: DAY_MS });
    if (!quota.allowed) {
      return { ok: false, message: limits.quotaMessage, retryAfterSeconds: quota.retryAfterSeconds };
    }
    return { ok: true, result: await run() };
  } finally {
    await releaseRateLimit(limits.slotKey);
  }
}

export function runWithExecutionLimits<T>(userId: string, run: () => Promise<T>): Promise<LimitedExecution<T>> {
  const limit = getDailyExecutionLimit();
  return runWithLimits(
    {
      slotKey: `sandbox:running:user:${userId}`,
      slotMs: 60_000,
      busyMessage: "Another code execution is still running. Please retry when it finishes.",
      quotaKey: `sandbox:daily:user:${userId}`,
      limit,
      quotaMessage: `Daily code execution limit reached (${limit}/day).`,
    },
    run,
  );
}

/** Starts asked by one user in a minute. A start that works takes 20 seconds or more, one at a time. */
export const PREVIEW_STARTS_PER_MINUTE = 4;

/**
 * The slot covers the start of a preview (route maxDuration 90 s), not the time it stays open.
 *
 * The work calls `useQuota` once it has a machine, and stops when it answers false: a start that
 * E2B refuses is not counted. The count is read first, so that no machine is asked past the limit.
 */
export async function runWithPreviewLimits<T>(
  userId: string,
  hasPaidAccess: boolean,
  run: (useQuota: () => Promise<boolean>) => Promise<T>,
): Promise<LimitedExecution<T>> {
  const max = getDailyPreviewLimit(hasPaidAccess);
  const quota = { key: `sandbox:preview:daily:user:${userId}`, max, windowMs: DAY_MS };
  const refused = (retryAfterSeconds: number) =>
    ({ ok: false, message: `Daily live preview limit reached (${max}/day).`, retryAfterSeconds }) as const;

  const slotKey = `sandbox:preview:running:user:${userId}`;
  const slot = await checkRateLimit({ key: slotKey, max: 1, windowMs: 120_000 });
  if (!slot.allowed) {
    return {
      ok: false,
      message: "Another live preview is still starting. Please retry in a moment.",
      retryAfterSeconds: slot.retryAfterSeconds,
    };
  }

  try {
    const usage = await peekRateLimit(quota);
    if (usage?.remaining === 0) return refused(Math.max(1, usage.resetsInSeconds));
    // A start that E2B refuses is quick and uses no quota: this bounds how often it is asked again.
    const pace = await checkRateLimit({
      key: `sandbox:preview:minute:user:${userId}`,
      max: PREVIEW_STARTS_PER_MINUTE,
      windowMs: 60_000,
    });
    if (!pace.allowed) {
      return { ok: false, message: "Too many requests. Please retry shortly.", retryAfterSeconds: pace.retryAfterSeconds };
    }
    let retryAfterSeconds: number | null = null;
    const result = await run(async () => {
      const counted = await checkRateLimit(quota);
      if (!counted.allowed) retryAfterSeconds = counted.retryAfterSeconds;
      return counted.allowed;
    });
    return retryAfterSeconds === null ? { ok: true, result } : refused(retryAfterSeconds);
  } finally {
    await releaseRateLimit(slotKey);
  }
}
