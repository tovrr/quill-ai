import { createMCPClient } from "@ai-sdk/mcp";
import { guardedFetch, OutboundUrlRefused, type Resolver } from "@/lib/extensions/mcp-url-guard";

// Talks the real Model Context Protocol (Streamable HTTP: JSON-RPC over POST) to a user's server:
// initialize, then tools/list page by page. Every request goes through guardedFetch, so the URL
// checks of mcp-url-guard (no internal host, no redirect, timeout, 1 MB cap) apply to each call.

export const MCP_MAX_TOOLS = 200;
export const MCP_MAX_TOOL_PAGES = 10;
export const MCP_DISCOVERY_TIMEOUT_MS = 20_000;
const MAX_DESCRIPTION_CHARS = 2_000;
const MAX_ERROR_CHARS = 300;
/** A tool's input schema is stored per server; one bigger than this is replaced by an empty object schema. */
export const MCP_MAX_SCHEMA_CHARS = 16_000;
/** All schemas of one server together; past this, the remaining tools keep an empty object schema. */
export const MCP_MAX_TOTAL_SCHEMA_CHARS = 512_000;
const EMPTY_SCHEMA = { type: "object", properties: {} };
const TIMEOUT_MESSAGE = "The MCP server did not answer in time.";

export type DiscoveredMcpTool = {
  toolName: string;
  toolDescription?: string;
  inputSchema?: unknown;
};

export type McpDiscoveryOptions = {
  production?: boolean;
  resolve?: Resolver;
  timeoutMs?: number;
};

export class McpDiscoveryError extends Error {
  constructor(message: string) {
    super(truncate(message, MAX_ERROR_CHARS));
    this.name = "McpDiscoveryError";
  }
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The URL refusal behind an error, if any: the transport wraps fetch errors in its own. */
export function findOutboundRefusal(error: unknown): OutboundUrlRefused | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof OutboundUrlRefused) return current;
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return undefined;
}

/** True when a request of the discovery timed out or was cancelled (fetch reports both as aborts). */
function isAbort(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof Error && (current.name === "AbortError" || current.name === "TimeoutError")) return true;
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return false;
}

function boundedSchema(schema: unknown, budget: { left: number }): unknown {
  let size: number;
  try {
    size = JSON.stringify(schema ?? null).length;
  } catch {
    return EMPTY_SCHEMA;
  }
  if (size > MCP_MAX_SCHEMA_CHARS || size > budget.left) return EMPTY_SCHEMA;
  budget.left -= size;
  return schema;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * fetch for the MCP transport. The optional GET stream (server-to-client messages) is refused
 * with 405, which the protocol allows: discovery only needs request/response, and guardedFetch
 * reads a whole body, so it could not hold a long stream open anyway.
 */
export function createGuardedMcpFetch(options: McpDiscoveryOptions = {}): typeof fetch {
  const mcpFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method === "GET") {
      return new Response(null, { status: 405, statusText: "Method Not Allowed" });
    }
    return guardedFetch(requestUrl(input), init ?? {}, {
      production: options.production,
      resolve: options.resolve,
    });
  };
  return mcpFetch as typeof fetch;
}

/** Connects to an MCP server, lists its tools and closes the session. */
export async function listMcpServerTools(
  url: string,
  headers: Record<string, string>,
  options: McpDiscoveryOptions = {},
): Promise<DiscoveredMcpTool[]> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? MCP_DISCOVERY_TIMEOUT_MS);
  let client: Awaited<ReturnType<typeof createMCPClient>> | undefined;
  try {
    client = await createMCPClient({
      clientName: "quill-ai",
      transport: {
        type: "http",
        url,
        headers,
        redirect: "error",
        fetch: createGuardedMcpFetch(options),
        // No DELETE on close: discovery is one-shot, the server expires the session, and a
        // closing request would outlive the discovery timeout.
        terminateSessionOnClose: false,
      },
      // Today's servers expect initialize as the first request.
      protocolVersionDiscovery: false,
      initializationOptions: { signal },
      onUncaughtError: () => {},
    });

    const tools: DiscoveredMcpTool[] = [];
    const schemaBudget = { left: MCP_MAX_TOTAL_SCHEMA_CHARS };
    let cursor: string | undefined;
    for (let page = 0; page < MCP_MAX_TOOL_PAGES && tools.length < MCP_MAX_TOOLS; page += 1) {
      const result = await client.listTools({
        params: cursor ? { cursor } : undefined,
        options: { signal },
      });
      for (const tool of result.tools) {
        if (tools.length >= MCP_MAX_TOOLS) break;
        const description = tool.description ?? tool.title;
        tools.push({
          toolName: tool.name,
          toolDescription: description ? truncate(description, MAX_DESCRIPTION_CHARS) : undefined,
          inputSchema: boundedSchema(tool.inputSchema, schemaBudget),
        });
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return tools;
  } catch (error) {
    const refusal = findOutboundRefusal(error);
    if (refusal) throw refusal;
    if (signal.aborted || isAbort(error)) throw new McpDiscoveryError(TIMEOUT_MESSAGE);
    const message = error instanceof Error ? error.message : "MCP connection failed";
    throw new McpDiscoveryError(message);
  } finally {
    await client?.close().catch(() => {});
  }
}
