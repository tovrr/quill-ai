import { checkRateLimit } from "@/lib/observability/rate-limit";

// What one account may add in a day through the routes that save what the caller sends.

const DAY_MS = 86_400_000;

type WriteLimit = {
  /** Requests per account and per day. */
  perDay: number;
  /** Characters of JSON saved by one request. */
  maxChars: number;
};

export const WRITE_LIMITS = {
  /** The page sends one conversation, once, after a sign-in. */
  guestImport: { perDay: 5, maxChars: 4_000_000 },
  /** `metadata` of a session sent by an agent: its other fields have their own length. */
  agentSession: { perDay: 200, maxChars: 8_000 },
} as const satisfies Record<string, WriteLimit>;

export type WriteRefusal = { status: 413 | 429; error: string; retryAfterSeconds?: number };

/** Null when `value` may be saved; it then counts as one of the day. */
export async function refuseWrite(kind: keyof typeof WRITE_LIMITS, userId: string, value: unknown): Promise<WriteRefusal | null> {
  const { perDay, maxChars } = WRITE_LIMITS[kind];
  if ((JSON.stringify(value) ?? "").length > maxChars) return { status: 413, error: "Too much data" };
  const { allowed, retryAfterSeconds } = await checkRateLimit({ key: `write:${kind}:user:${userId}`, max: perDay, windowMs: DAY_MS });
  return allowed ? null : { status: 429, error: "Too many requests. Please try again later.", retryAfterSeconds };
}
