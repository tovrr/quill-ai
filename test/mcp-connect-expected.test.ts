import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  listTools: vi.fn(),
  replaceTools: vi.fn(),
  updateServer: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void task() };
});
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-test" } }) } },
}));
// These routes are closed while the pages say "coming soon" (test/extensions-closed.test.ts).
// Their checks must still hold on the day they open.
vi.mock("@/lib/extensions/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/extensions/availability")>()),
  EXTENSIONS_OPEN: { mcp: true, skills: true },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({
  getMcpServerById: async () => ({
    id: "srv-1",
    userId: "user-test",
    url: "https://mcp.example.test/mcp",
    authType: "none",
  }),
  replaceMcpToolsForServer: mocks.replaceTools,
  updateMcpServerByUserId: mocks.updateServer,
}));
vi.mock("@/lib/extensions/mcp-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/extensions/mcp-client")>();
  return { ...actual, listMcpServerTools: mocks.listTools };
});

import { McpDiscoveryError } from "@/lib/extensions/mcp-client";
import { POST } from "@/app/api/mcp/servers/[serverId]/connect/route";

async function connect() {
  const res = await POST(new NextRequest("http://localhost/api/mcp/servers/srv-1/connect", { method: "POST" }), {
    params: Promise.resolve({ serverId: "srv-1" }),
  });
  await Promise.resolve();
  const reports = vi
    .mocked(console.error)
    .mock.calls.map((call) => String(call[0]))
    .filter((line) => line.includes('"event":"server.error"'));
  return { res, reports };
}

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.listTools.mockReset();
  mocks.replaceTools.mockReset();
  mocks.updateServer.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/mcp/servers/[serverId]/connect", () => {
  it("does not report the user's own MCP server being down", async () => {
    mocks.listTools.mockRejectedValue(new McpDiscoveryError("server answered 503"));
    const { res, reports } = await connect();
    expect(res.status).toBe(502);
    expect(reports).toEqual([]);
  });

  it("reports a failure of our own database write", async () => {
    mocks.listTools.mockResolvedValue([{ toolName: "search" }]);
    mocks.replaceTools.mockRejectedValue(new Error("connection terminated"));
    const { res, reports } = await connect();
    expect(res.status).toBe(502);
    expect(reports).toHaveLength(1);
  });
});
