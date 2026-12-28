import { checkRateLimit } from "@/lib/observability/rate-limit";

// Size and daily limits of the knowledge base, for one account.

const DAY_MS = 86_400_000;

export const RAG_LIMITS = { ingestPerDay: 20, searchPerDay: 200, documentChars: 200_000, queryChars: 2_000 } as const;

export async function consumeRagQuota(kind: "ingest" | "search", userId: string): Promise<boolean> {
  const max = kind === "ingest" ? RAG_LIMITS.ingestPerDay : RAG_LIMITS.searchPerDay;
  return (await checkRateLimit({ key: `rag:${kind}:user:${userId}`, max, windowMs: DAY_MS })).allowed;
}
