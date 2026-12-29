import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { parseBoundedInt } from "@/lib/auth/security";
import {
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
  withRequestHeaders,
} from "@/lib/observability/logging";
import { getArtifactVersionsByUserId } from "@/lib/data/db-helpers";

export const dynamic = "force-dynamic";

// Read only: the server saves a version itself when it makes a creation (src/lib/chat/two-pass-builder.ts).
export async function GET(req: NextRequest) {
  const context = createApiRequestContext(req, "/api/artifacts/versions");

  try {
    const session = await auth.api.getSession({ headers: await nextHeaders() });
    if (!session?.user?.id) {
      logApiStart(context);
      logApiCompletion(context, { status: 401, error: "unauthorized" });
      return withRequestHeaders(NextResponse.json({ error: "Unauthorized" }, { status: 401 }), context.requestId);
    }

    context.userId = session.user.id;
    logApiStart(context);

    const url = new URL(req.url);
    const limit = parseBoundedInt(url.searchParams.get("limit"), 50, 1, 100);

    const versions = await getArtifactVersionsByUserId(session.user.id, limit);
    logApiCompletion(context, { status: 200 });
    return withRequestHeaders(NextResponse.json({ versions }), context.requestId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "artifact_versions_get_failed";
    logApiCompletion(context, { status: 500, error: message });
    return withRequestHeaders(NextResponse.json({ error: "Internal server error" }, { status: 500 }), context.requestId);
  }
}
