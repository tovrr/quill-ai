import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/server";
import { canControlAgents } from "@/lib/agent/control-access";
import { listAgentsState } from "@/lib/data/agent-control";

export const dynamic = "force-dynamic";

/** The signed-in user's agents outside Nirlo, and their actions that wait for an answer. */
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const [state, canControl] = await Promise.all([listAgentsState(session.user.id), canControlAgents(session.user.id)]);
    return NextResponse.json({ ...state, canControl }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.warn(JSON.stringify({ event: "agent_control.read_failed", error: error instanceof Error ? error.name : "unknown" }));
    return NextResponse.json({ error: "Agents are not available" }, { status: 503 });
  }
}
