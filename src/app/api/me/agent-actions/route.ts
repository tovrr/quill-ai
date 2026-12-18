import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { actionLogToCsv } from "@/lib/agent/action-log";
import { AGENT_ACTIONS_EXPORT_LIMIT, listAgentActions } from "@/lib/data/agent-actions";

export const dynamic = "force-dynamic";

/** The signed-in user's agent action log as CSV, newest first (read only). */
export async function GET() {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rows = await listAgentActions(sessionData.user.id, AGENT_ACTIONS_EXPORT_LIMIT);
  if (!rows) {
    return NextResponse.json({ error: "The activity log is not available right now." }, { status: 503 });
  }

  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(actionLogToCsv(rows), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="nirlo-agent-activity-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
