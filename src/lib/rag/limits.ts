import type { WriteRefusal } from "@/lib/data/write-limits";
import { checkRateLimit } from "@/lib/observability/rate-limit";

// Size and daily limits of the knowledge base, for one account.

const DAY_MS = 86_400_000;

export const RAG_LIMITS = { ingestPerDay: 20, searchPerDay: 200, documentChars: 200_000, queryChars: 2_000 } as const;

/** Null when the request may go on; it then counts as one of the day. */
export async function refuseRagRequest(kind: "ingest" | "search", userId: string): Promise<WriteRefusal | null> {
  const max = kind === "ingest" ? RAG_LIMITS.ingestPerDay : RAG_LIMITS.searchPerDay;
  const { allowed, retryAfterSeconds } = await checkRateLimit({ key: `rag:${kind}:user:${userId}`, max, windowMs: DAY_MS });
  return allowed ? null : { status: 429, error: "Too many requests. Please try again later.", retryAfterSeconds };
}
