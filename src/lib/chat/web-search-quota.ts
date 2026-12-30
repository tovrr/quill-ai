import { checkRateLimit, peekRateLimit, type RateLimitUsage } from "@/lib/observability/rate-limit";

// The daily web search quota, shared by the Web search button (charged up front in
// access-gates.ts) and by search that Quill turns on by itself (charged by the web_search
// tool at its first real search, so a message that never searches costs nothing).

const DAY_MS = 86_400_000;

export function getDailyWebSearchLimit(hasPaidAccess: boolean): number {
  return hasPaidAccess
    ? Number(process.env.WEB_SEARCH_DAILY_REQUESTS_PAID ?? "100")
    : Number(process.env.WEB_SEARCH_DAILY_REQUESTS_FREE ?? "20");
}

function quotaKey(userId: string) {
  return `websearch:daily:user:${userId}`;
}

/** Uses one unit of the user's daily search quota. Returns whether it was allowed. */
export async function consumeWebSearchQuota(input: { userId: string; hasPaidAccess: boolean }) {
  const limit = getDailyWebSearchLimit(input.hasPaidAccess);
  const quota = await checkRateLimit({ key: quotaKey(input.userId), max: limit, windowMs: DAY_MS });
  return { allowed: quota.allowed, limit, unavailable: quota.unavailable };
}

/** How many searches the user has left today, without using one. Null when it cannot be read. */
export async function getWebSearchQuotaUsage(input: { userId: string; hasPaidAccess: boolean }): Promise<RateLimitUsage | null> {
  return peekRateLimit({ key: quotaKey(input.userId), max: getDailyWebSearchLimit(input.hasPaidAccess), windowMs: DAY_MS });
}
