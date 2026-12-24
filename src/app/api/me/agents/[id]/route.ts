import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { RULE_LEVELS } from "@/lib/agent/control";
import { recordAction } from "@/lib/agent/action-log";
import { updateAgentControl } from "@/lib/data/agent-control";

export const dynamic = "force-dynamic";

const level = z.enum(RULE_LEVELS);
const changeSchema = z.union([
  z.strictObject({ stopped: z.boolean() }),
  z.strictObject({ rules: z.strictObject({ push: level, delete: level, deploy: level }) }),
]);

/** Stops or resumes one of the signed-in user's agents, or changes its rules. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const change = changeSchema.safeParse(await request.json().catch(() => null));
  if (!change.success) return NextResponse.json({ error: "Invalid change" }, { status: 422 });

  if (!(await updateAgentControl((await params).id, session.user.id, change.data))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await recordAction({
    userId: session.user.id,
    source: "audit",
    action: "stopped" in change.data ? (change.data.stopped ? "agent.stop" : "agent.resume") : "agent.rules",
    status: "executed",
    argsMasked: change.data,
  });
  return NextResponse.json({ ok: true });
}
