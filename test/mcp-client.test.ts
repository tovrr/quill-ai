import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeMcpServer } from "./helpers/fake-mcp-server";
import {
  MCP_MAX_SCHEMA_CHARS,
  MCP_MAX_TOOLS,
  McpDiscoveryError,
  createGuardedMcpFetch,
  listMcpServerTools,
} from "@/lib/extensions/mcp-client";
import { OutboundUrlRefused, guardedFetch } from "@/lib/extensions/mcp-url-guard";

const PUBLIC = { production: true, resolve: async () => ["93.184.216.34"] };
const URL_ = "https://mcp.example.com/mcp";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listMcpServerTools", () => {
  it("speaks MCP: initialize, then tools/list, then closes", async () => {
    const server = createFakeMcpServer({
      tools: [{ name: "search_issues", description: "Search issues", inputSchema: { type: "object", properties: { q: { type: "string" } } } }],
    });
    vi.stubGlobal("fetch", vi.fn(server.handler));

    const tools = await listMcpServerTools(URL_, { Authorization: "Bearer t0ken" }, PUBLIC);

    expect(tools).toEqual([
      {
        toolName: "search_issues",
        toolDescription: "Search issues",
        inputSchema: { type: "object", properties: { q: { type: "string" } } },
      },
    ]);
    const rpc = server.calls.filter((c) => c.method === "POST").map((c) => c.rpcMethod);
    expect(rpc[0]).toBe("initialize");
    expect(rpc).toContain("tools/list");
    expect(server.calls.every((c) => c.url === URL_)).toBe(true);
    expect(server.calls.find((c) => c.rpcMethod === "tools/list")?.headers.authorization).toBe("Bearer t0ken");
    // The server-to-client GET stream is never opened.
    expect(server.calls.some((c) => c.method === "GET")).toBe(false);
  });

  it("reads SSE answers", async () => {
    const server = createFakeMcpServer({ sse: true, tools: [{ name: "a" }, { name: "b" }] });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const tools = await listMcpServerTools(URL_, {}, PUBLIC);
    expect(tools.map((t) => t.toolName)).toEqual(["a", "b"]);
  });

  it("follows pagination and caps the number of tools", async () => {
    const many = Array.from({ length: MCP_MAX_TOOLS + 30 }, (_, i) => ({ name: `tool_${i}` }));
    const server = createFakeMcpServer({ tools: many, pageSize: 50 });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const tools = await listMcpServerTools(URL_, {}, PUBLIC);
    expect(tools).toHaveLength(MCP_MAX_TOOLS);
    expect(tools[60].toolName).toBe("tool_60");
    expect(server.calls.filter((c) => c.rpcMethod === "tools/list").length).toBe(MCP_MAX_TOOLS / 50);
  });

  it("truncates long descriptions", async () => {
    const server = createFakeMcpServer({ tools: [{ name: "x", description: "d".repeat(5000) }] });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const [tool] = await listMcpServerTools(URL_, {}, PUBLIC);
    expect(tool.toolDescription!.length).toBeLessThanOrEqual(2000);
  });

  it("refuses an internal address before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(listMcpServerTools("https://169.254.169.254/mcp", {}, { production: true })).rejects.toBeInstanceOf(
      OutboundUrlRefused,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a host that resolves to a private address", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      listMcpServerTools(URL_, {}, { production: true, resolve: async () => ["10.0.0.5"] }),
    ).rejects.toMatchObject({ code: "url_host_forbidden" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a redirect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } })));
    await expect(listMcpServerTools(URL_, {}, PUBLIC)).rejects.toMatchObject({ code: "url_redirect_forbidden" });
  });

  it("reports an HTTP error as a short discovery error", async () => {
    const server = createFakeMcpServer({ failWith: { status: 401, body: "x".repeat(10_000) } });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const error = await listMcpServerTools(URL_, {}, PUBLIC).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpDiscoveryError);
    expect((error as Error).message.length).toBeLessThanOrEqual(300);
  });

  it("gives up after its timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );
    const error = await listMcpServerTools(URL_, {}, { ...PUBLIC, timeoutMs: 50 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpDiscoveryError);
    expect((error as Error).message).toMatch(/did not answer in time/);
  });
});

describe("listMcpServerTools, bounds", () => {
  it("never sends a request after discovery: no DELETE on close", async () => {
    const server = createFakeMcpServer({ tools: [{ name: "a" }] });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    await listMcpServerTools(URL_, {}, PUBLIC);
    expect(server.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("ends within its timeout even when every request hangs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );
    const started = Date.now();
    await listMcpServerTools(URL_, {}, { ...PUBLIC, timeoutMs: 100 }).catch(() => {});
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("reports a request that timed out on its own as a timeout", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }));
    const error = await listMcpServerTools(URL_, {}, PUBLIC).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/did not answer in time/);
  });

  it("replaces an oversized input schema with an empty object schema", async () => {
    const huge = { type: "object", properties: { x: { type: "string", description: "y".repeat(MCP_MAX_SCHEMA_CHARS) } } };
    const small = { type: "object", properties: { q: { type: "string" } } };
    const server = createFakeMcpServer({ tools: [{ name: "big", inputSchema: huge }, { name: "ok", inputSchema: small }] });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const [big, ok] = await listMcpServerTools(URL_, {}, PUBLIC);
    expect(big.inputSchema).toEqual({ type: "object", properties: {} });
    expect(ok.inputSchema).toEqual(small);
  });

  it("caps the schemas of one server as a whole", async () => {
    const schema = { type: "object", properties: { x: { type: "string", description: "z".repeat(MCP_MAX_SCHEMA_CHARS - 100) } } };
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `t${i}`, inputSchema: schema }));
    const server = createFakeMcpServer({ tools: many });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const tools = await listMcpServerTools(URL_, {}, PUBLIC);
    const total = tools.reduce((n, t) => n + JSON.stringify(t.inputSchema).length, 0);
    expect(total).toBeLessThanOrEqual(512_000 + 60 * 40);
    expect(tools.at(-1)?.inputSchema).toEqual({ type: "object", properties: {} });
  });
});

describe("createGuardedMcpFetch", () => {
  it("answers GET with 405 without any network call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await createGuardedMcpFetch(PUBLIC)(URL_, { method: "GET" });
    expect(res.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("guardedFetch", () => {
  it("lets the caller's signal cancel the request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );
    const controller = new AbortController();
    const pending = guardedFetch(URL_, { signal: controller.signal }, PUBLIC);
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
