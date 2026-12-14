// A minimal MCP server for tests: answers the Streamable HTTP requests of the MCP client
// (initialize, notifications, tools/list with pagination, DELETE on close) as a fetch function.

export type FakeMcpTool = { name: string; description?: string; inputSchema?: Record<string, unknown> };

export type FakeMcpServerOptions = {
  tools?: FakeMcpTool[];
  pageSize?: number;
  /** Answer JSON-RPC requests as a one-event SSE stream instead of JSON. */
  sse?: boolean;
  /** Status and body to return for every request instead of a valid answer. */
  failWith?: { status: number; body?: string };
};

export type FakeMcpCall = { method: string; url: string; rpcMethod?: string; headers: Record<string, string> };

export function createFakeMcpServer(options: FakeMcpServerOptions = {}) {
  const tools = options.tools ?? [];
  const pageSize = options.pageSize ?? 100;
  const calls: FakeMcpCall[] = [];

  const handler = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, url, rpcMethod: body?.method as string | undefined, headers });

    if (options.failWith) return new Response(options.failWith.body ?? "", { status: options.failWith.status });
    if (method === "GET") return new Response(null, { status: 405 });
    if (method === "DELETE") return new Response(null, { status: 200 });
    if (!body || body.id === undefined) return new Response(null, { status: 202 });

    let result: unknown;
    if (body.method === "initialize") {
      const params = body.params as { protocolVersion?: string } | undefined;
      result = {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "fake-mcp", version: "1.0.0" },
      };
    } else if (body.method === "tools/list") {
      const cursor = Number((body.params as { cursor?: string } | undefined)?.cursor ?? 0);
      const page = tools.slice(cursor, cursor + pageSize).map((tool) => ({
        inputSchema: { type: "object", properties: {} },
        ...tool,
      }));
      const next = cursor + pageSize < tools.length ? String(cursor + pageSize) : undefined;
      result = next ? { tools: page, nextCursor: next } : { tools: page };
    } else {
      const error = { code: -32601, message: "Method not found" };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, error }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    const message = JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
    const responseHeaders = { "mcp-session-id": "session-1" };
    if (options.sse) {
      return new Response(`event: message\ndata: ${message}\n\n`, {
        status: 200,
        headers: { ...responseHeaders, "content-type": "text/event-stream" },
      });
    }
    return new Response(message, { status: 200, headers: { ...responseHeaders, "content-type": "application/json" } });
  };

  return { handler, calls };
}
