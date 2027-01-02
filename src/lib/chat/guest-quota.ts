import { checkRateLimit, giveBackRateLimit } from "@/lib/observability/rate-limit";

// Messages a guest may send per day, counted on the server by IP address: a guest has no
// account to count under.

const DAY_MS = 86_400_000;
const DEFAULT_GUEST_DAILY_MESSAGES = 10;

export function getGuestDailyLimit(): number {
  const parsed = Number(process.env.GUEST_DAILY_MESSAGES ?? DEFAULT_GUEST_DAILY_MESSAGES);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEFAULT_GUEST_DAILY_MESSAGES;
}

const quotaKey = (ip: string) => `chat:daily:guest:${ip}`;

/** Uses one message of the guest's daily quota. */
export async function consumeGuestMessageQuota(ip: string): Promise<{ allowed: boolean; limit: number; unavailable?: true }> {
  const limit = getGuestDailyLimit();
  const quota = await checkRateLimit({ key: quotaKey(ip), max: limit, windowMs: DAY_MS });
  return { allowed: quota.allowed, limit, unavailable: quota.unavailable };
}

/** Gives back the message that consumeGuestMessageQuota has just counted: it was refused after that, and not for the guest's doing. */
export const giveBackGuestMessage = (ip: string): Promise<void> => giveBackRateLimit(quotaKey(ip));
