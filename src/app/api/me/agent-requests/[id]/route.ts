import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { recordAction } from "@/lib/agent/action-log";
import { answerAgentRequest } from "@/lib/data/agent-control";

export const dynamic = "force-dynamic";

const answerSchema = z.strictObject({ approved: z.boolean() });

/**
 * The signed-in user's answer to an action that waits. A session only: the agent's own key can
 * ask, never approve. Any plan can answer: a request made on Pro must not stay stuck after it ends.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const answer = answerSchema.safeParse(await request.json().catch(() => null));
  if (!answer.success) return NextResponse.json({ error: "Invalid answer" }, { status: 422 });

  const { approved } = answer.data;
  const row = await answerAgentRequest((await params).id, session.user.id, approved);
  if (!row) return NextResponse.json({ error: "This request is closed" }, { status: 409 });
  await recordAction({
    userId: row.userId,
    source: "claude-code",
    requestId: row.sessionId,
    action: row.tool,
    risk: row.risks.join(", "),
    status: approved ? "approved" : "denied",
    argsMasked: { lines: row.lines },
  });
  return NextResponse.json({ ok: true });
}
