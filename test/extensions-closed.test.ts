import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The MCP and Skills pages say "coming soon": the server must not add, change or connect anything
// either, while the person can still list, remove and revoke what was saved before.

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getMcpServersByUserId: vi.fn(),
  createMcpServer: vi.fn(),
  getMcpServerById: vi.fn(),
  getMcpToolsByServerId: vi.fn(),
  updateMcpServerByUserId: vi.fn(),
  deleteMcpServerByUserId: vi.fn(),
  replaceMcpToolsForServer: vi.fn(),
  getUserSkills: vi.fn(),
  installUserSkill: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => mocks);

import { GET as listServers, POST as createServer } from "@/app/api/mcp/servers/route";
import { DELETE as deleteServer, GET as getServer, PATCH as updateServer } from "@/app/api/mcp/servers/[serverId]/route";
import { POST as connectServer } from "@/app/api/mcp/servers/[serverId]/connect/route";
import { GET as startOAuth } from "@/app/api/mcp/servers/[serverId]/oauth/start/route";
import { GET as finishOAuth } from "@/app/api/mcp/servers/[serverId]/oauth/callback/route";
import { POST as revokeOAuth } from "@/app/api/mcp/servers/[serverId]/oauth/revoke/route";
import { GET as listSkills, POST as installSkill } from "@/app/api/skills/route";
import { SKILLS_REGISTRY } from "@/lib/extensions/skills";

const OWNER = "owner-1";
const params = { params: Promise.resolve({ serverId: "srv-1" }) };
const req = (method: string, body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/test${query}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// Requests that an open route accepts, so a 404 can only come from the closed gate.
const closedRoutes: [string, () => Promise<Response>][] = [
  ["add an MCP server", () => createServer(req("POST", { name: "Docs", url: "https://mcp.example.com" }))],
  ["change an MCP server", () => updateServer(req("PATCH", { name: "New name" }), params)],
  ["connect an MCP server", () => connectServer(req("POST"), params)],
  ["start the MCP sign-in", () => startOAuth(req("GET"), params)],
  ["finish the MCP sign-in", () => finishOAuth(req("GET", undefined, "?code=c&state=state-123"), params)],
  ["install a skill", () => installSkill(req("POST", { skillId: SKILLS_REGISTRY[0].id }))],
];

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  const server = {
    id: "srv-1",
    userId: OWNER,
    name: "Docs",
    url: "https://mcp.example.com",
    authType: "none",
    oauthAuthorizeUrl: "https://auth.example.com/authorize",
    oauthTokenUrl: "https://auth.example.com/token",
    oauthClientId: "client",
    oauthRedirectUri: "https://nirlo.app/callback",
    oauthState: "state-123",
  };
  mocks.getSession.mockResolvedValue({ user: { id: OWNER } });
  mocks.getMcpServerById.mockResolvedValue(server);
  mocks.getMcpServersByUserId.mockResolvedValue([server]);
  mocks.getMcpToolsByServerId.mockResolvedValue([]);
  mocks.updateMcpServerByUserId.mockResolvedValue(server);
  mocks.deleteMcpServerByUserId.mockResolvedValue(true);
  mocks.getUserSkills.mockResolvedValue([]);
});

describe("while MCP and Skills are coming soon", () => {
  it.each(closedRoutes)("the server does not %s", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    for (const write of [
      mocks.createMcpServer,
      mocks.updateMcpServerByUserId,
      mocks.replaceMcpToolsForServer,
      mocks.installUserSkill,
      fetchMock,
    ]) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it.each(closedRoutes)("a visitor without an account still gets 401 to %s", async (_name, call) => {
    mocks.getSession.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });

  it("still lists the saved servers and skills", async () => {
    expect((await (await listServers(req("GET"))).json()).servers).toHaveLength(1);
    expect((await getServer(req("GET"), params)).status).toBe(200);
    expect((await listSkills(req("GET"))).status).toBe(200);
  });

  it("still removes a saved server and revokes its access", async () => {
    expect((await deleteServer(req("DELETE"), params)).status).toBe(200);
    expect(mocks.deleteMcpServerByUserId).toHaveBeenCalledWith("srv-1", OWNER);
    expect((await revokeOAuth(req("POST"), params)).status).toBe(200);
    expect(mocks.updateMcpServerByUserId).toHaveBeenCalledWith(
      "srv-1",
      OWNER,
      expect.objectContaining({ oauthAccessTokenEnc: null, oauthRefreshTokenEnc: null }),
    );
  });
});
