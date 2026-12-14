import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { logAuditEvent } from "@/lib/data/audit-log";
import {
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
  withRequestHeaders,
} from "@/lib/observability/logging";
import {
  getMcpServerById,
  replaceMcpToolsForServer,
  updateMcpServerByUserId,
} from "@/lib/data/db-helpers";
import { readMcpAuthToken, resolveMcpBearerToken } from "@/lib/extensions/mcp-oauth";
import { guardedFetch } from "@/lib/extensions/mcp-url-guard";

export const dynamic = "force-dynamic";

// POST /api/mcp/servers/[serverId]/connect
// Fetches the MCP server's tool list using the MCP protocol (GET /tools) and
// persists discovered tools.  Auth tokens are forwarded in the Authorization
// header when configured.  The URL goes through guardedFetch: no internal host, no redirect,
// 10 s timeout.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ serverId: string }> }
) {
  const context = createApiRequestContext(req, "/api/mcp/servers/[serverId]/connect");
  try {
    const session = await auth.api.getSession({ headers: await nextHeaders() });
    if (!session?.user?.id) {
      logApiStart(context);
      logApiCompletion(context, { status: 401, error: "unauthorized" });
      return withRequestHeaders(NextResponse.json({ error: "Unauthorized" }, { status: 401 }), context.requestId);
    }

    context.userId = session.user.id;
    logApiStart(context);

    const { serverId } = await params;
    const server = await getMcpServerById(serverId);
    if (!server || server.userId !== session.user.id) {
      logApiCompletion(context, { status: 404, error: "not_found" });
      return withRequestHeaders(NextResponse.json({ error: "Not found" }, { status: 404 }), context.requestId);
    }

    const requestHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    // A stored token that no longer decrypts (rotated key, damaged value) marks the server as
    // failed, like any other connection error, instead of a bare 500.
    try {
      if (server.authType === "bearer") {
        const token = resolveMcpBearerToken(server);
        if (token) {
          requestHeaders["Authorization"] = `Bearer ${token}`;
        }
      } else if (server.authType === "basic") {
        const credentials = readMcpAuthToken(server.authToken);
        if (credentials) {
          requestHeaders["Authorization"] = `Basic ${Buffer.from(credentials).toString("base64")}`;
        }
      }
    } catch {
      await updateMcpServerByUserId(serverId, session.user.id, {
        status: "error",
        lastConnectedAt: new Date(),
        toolCount: 0,
      });
      logApiCompletion(context, { status: 502, error: "mcp_token_unreadable" });
      return withRequestHeaders(
        NextResponse.json(
          { error: "The saved token can no longer be read. Save it again.", code: "mcp_token_unreadable", status: "error" },
          { status: 502 },
        ),
        context.requestId,
      );
    }

    let tools: { toolName: string; toolDescription?: string; inputSchema?: unknown }[] = [];
    let status: "connected" | "error" = "error";

    try {
      // The server URL is user-supplied: refuse internal hosts and redirects; the whole call,
      // body included, times out after 10 s and the body is capped at 1 MB.
      const baseUrl = server.url.replace(/\/$/, "");
      const res = await guardedFetch(`${baseUrl}/tools`, { headers: requestHeaders });

      if (!res.ok) {
        await updateMcpServerByUserId(serverId, session.user.id, {
          status: "error",
          lastConnectedAt: new Date(),
          toolCount: 0,
        });
        logApiCompletion(context, { status: 502, error: "upstream_status" });
        return withRequestHeaders(NextResponse.json(
          { error: `Server returned ${res.status}`, status: "error" },
          { status: 502 }
        ), context.requestId);
      }

      const data = (await res.json()) as unknown;

      // Normalise two common MCP tool-list shapes:
      // 1. { tools: [...] }
      // 2. [...] (bare array)
      const raw =
        Array.isArray(data)
          ? data
          : (typeof data === "object" && data !== null && Array.isArray((data as Record<string, unknown>).tools))
            ? (data as Record<string, unknown>).tools as unknown[]
            : [];

      tools = raw.map((t) => {
        const item = t as Record<string, unknown>;
        return {
          toolName: String(item.name ?? item.toolName ?? "unnamed"),
          toolDescription: typeof item.description === "string" ? item.description : undefined,
          inputSchema: item.inputSchema ?? item.parameters ?? undefined,
        };
      });

      await replaceMcpToolsForServer(serverId, session.user.id, tools);
      await updateMcpServerByUserId(serverId, session.user.id, {
        status: "connected",
        lastConnectedAt: new Date(),
        toolCount: tools.length,
      });
      status = "connected";
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      await updateMcpServerByUserId(serverId, session.user.id, {
        status: "error",
        lastConnectedAt: new Date(),
        toolCount: 0,
      });
      logApiCompletion(context, { status: 502, error: msg });
      return withRequestHeaders(NextResponse.json({ error: msg, status: "error" }, { status: 502 }), context.requestId);
    }

    logAuditEvent({
      action: "mcp.server.connected",
      userId: session.user.id,
      requestId: context.requestId,
      targetId: serverId,
      metadata: {
        toolCount: tools.length,
      },
    });

    logApiCompletion(context, { status: 200 });
    return withRequestHeaders(NextResponse.json({ status, tools }), context.requestId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "mcp_server_connect_failed";
    logApiCompletion(context, { status: 500, error: message });
    return withRequestHeaders(NextResponse.json({ error: "Internal server error" }, { status: 500 }), context.requestId);
  }
}
