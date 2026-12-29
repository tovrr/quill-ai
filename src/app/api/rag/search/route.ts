/**
 * POST /api/rag/search
 * Semantic search over the user's knowledge base.
 *
 * Body: { query: string, limit?: number }
 * Returns: { results: SearchResult[] }
 */

import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { embedText } from "@/lib/rag/embed";
import { retryHeaders } from "@/lib/data/write-limits";
import { RAG_LIMITS, refuseRagRequest } from "@/lib/rag/limits";
import { describeErrorForLog } from "@/lib/autopilot/errors";
import { searchChunks } from "@/lib/rag/search";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  let body: { query?: string; limit?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { query, limit = 5 } = body;

  if (!query || typeof query !== "string" || query.trim().length === 0) {
    return NextResponse.json({ error: "query is required" }, { status: 400 });
  }

  const parsedLimit =
    typeof limit === "number" && Number.isFinite(limit)
      ? limit
      : typeof limit === "string" && limit.trim().length > 0 && Number.isFinite(Number(limit))
        ? Number(limit)
        : NaN;

  if (!Number.isFinite(parsedLimit)) {
    return NextResponse.json({ error: "limit must be a valid number" }, { status: 400 });
  }

  const clampedLimit = Math.min(Math.max(1, parsedLimit), 20);

  if (query.length > RAG_LIMITS.queryChars) {
    return NextResponse.json({ error: "query is too long" }, { status: 413 });
  }
  const refusal = await refuseRagRequest("search", userId);
  if (refusal) {
    return NextResponse.json({ error: refusal.error }, { status: refusal.status, headers: retryHeaders(refusal) });
  }

  let embedding: number[];
  try {
    embedding = await embedText(query.trim());
  } catch (err) {
    console.error(JSON.stringify({ event: "rag.embedding_failed", ...describeErrorForLog(err) }));
    return NextResponse.json({ error: "Embedding failed" }, { status: 500 });
  }

  const results = await searchChunks(embedding, userId, clampedLimit);

  return NextResponse.json({ results });
}
