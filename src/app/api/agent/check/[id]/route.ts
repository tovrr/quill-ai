import { NextResponse } from "next/server";
import { recordAction } from "@/lib/agent/action-log";
import { findAgentKey } from "@/lib/agent/api-key";
import { NO_ANSWER } from "@/lib/agent/control";
import { expireAgentRequest, readAgentRequest } from "@/lib/data/agent-control";

export const dynamic = "force-dynamic";

/** The answer to a request of POST /api/agent/check, for the agent that waits for it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const key = await findAgentKey(request);
  if (!key) return NextResponse.json({ error: "Invalid agent key" }, { status: 401 });

  const row = await readAgentRequest((await params).id, key.id);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (row.stopped) return NextResponse.json({ status: "stopped" });
  if (row.status !== "pending" || row.expiresAt.getTime() > Date.now()) return NextResponse.json({ status: row.status });

  if (await expireAgentRequest(row.id)) {
    await recordAction({
      userId: row.userId,
      source: "claude-code",
      requestId: row.sessionId,
      action: row.tool,
      risk: row.risks.join(", "),
      status: "denied",
      argsMasked: { lines: row.lines },
      error: NO_ANSWER,
    });
  }
  return NextResponse.json({ status: "expired" });
}
