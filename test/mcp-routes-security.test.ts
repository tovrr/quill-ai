import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Route-level guard rails for the MCP server API: a later edit that drops a URL check, a token
// filter or the guarded fetch fails here, not in production.

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getMcpServersByUserId: vi.fn(),
  createMcpServer: vi.fn(),
  getMcpServerById: vi.fn(),
  getMcpToolsByServerId: vi.fn(),
  updateMcpServerByUserId: vi.fn(),
  deleteMcpServerByUserId: vi.fn(),
  replaceMcpToolsForServer: vi.fn(),
  guardedFetch: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
// These routes are closed while the pages say "coming soon" (test/extensions-closed.test.ts).
// Their checks must still hold on the day they open.
vi.mock("@/lib/extensions/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/extensions/availability")>()),
  EXTENSIONS_OPEN: { mcp: true, skills: true },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({
  getMcpServersByUserId: mocks.getMcpServersByUserId,
  createMcpServer: mocks.createMcpServer,
  getMcpServerById: mocks.getMcpServerById,
  getMcpToolsByServerId: mocks.getMcpToolsByServerId,
  updateMcpServerByUserId: mocks.updateMcpServerByUserId,
  deleteMcpServerByUserId: mocks.deleteMcpServerByUserId,
  replaceMcpToolsForServer: mocks.replaceMcpToolsForServer,
}));
// The real guard runs, wrapped so the tests can see that the connect route goes through it.
vi.mock("@/lib/extensions/mcp-url-guard", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/extensions/mcp-url-guard")>();
  mocks.guardedFetch.mockImplementation(real.guardedFetch);
  return { ...real, guardedFetch: mocks.guardedFetch };
});

import { GET as listServers, POST as createServer } from "@/app/api/mcp/servers/route";
import { GET as getServer, PATCH as updateServer } from "@/app/api/mcp/servers/[serverId]/route";
import { POST as connectServer } from "@/app/api/mcp/servers/[serverId]/connect/route";
import { createFakeMcpServer } from "./helpers/fake-mcp-server";

const OWNER = "owner-1";
const SECRET_FIELDS = ["authToken", "oauthClientSecretEnc", "oauthAccessTokenEnc", "oauthRefreshTokenEnc", "oauthState"];

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "srv-1",
  userId: OWNER,
  name: "Docs",
  url: "https://mcp.example.com",
  description: null,
  authType: "bearer",
  authToken: "quill-v1:aaa:bbb:ccc",
  oauthClientSecretEnc: "quill-v1:ddd:eee:fff",
  oauthAccessTokenEnc: null,
  oauthRefreshTokenEnc: null,
  oauthState: "state-123",
  status: "disconnected",
  toolCount: 0,
  ...overrides,
});

const req = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/mcp/servers", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = { params: Promise.resolve({ serverId: "srv-1" }) };

function expectNoSecrets(server: Record<string, unknown>) {
  for (const field of SECRET_FIELDS) expect(server, field).not.toHaveProperty(field);
  expect(JSON.stringify(server)).not.toContain("quill-v1:");
  expect(JSON.stringify(server)).not.toContain("state-123");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MCP_OAUTH_ENCRYPTION_KEY", "test-key-for-mcp-route-tests");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.getSession.mockResolvedValue({ user: { id: OWNER } });
  mocks.getMcpServerById.mockResolvedValue(row());
  mocks.getMcpServersByUserId.mockResolvedValue([row()]);
  mocks.getMcpToolsByServerId.mockResolvedValue([]);
  mocks.createMcpServer.mockImplementation(async (input: Record<string, unknown>) => row(input));
  mocks.updateMcpServerByUserId.mockImplementation(async (_id: string, _owner: string, updates: object) => row(updates));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/mcp/servers", () => {
  it.each([
    ["http://mcp.example.com", "url_https_required"],
    ["https://169.254.169.254/latest", "url_host_forbidden"],
    ["https://localhost:8811", "url_host_forbidden"],
  ])("refuses the server URL %s with its code and saves nothing", async (url, code) => {
    const res = await createServer(req("POST", { name: "x", url }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code });
    expect(mocks.createMcpServer).not.toHaveBeenCalled();
  });

  it("refuses an internal OAuth token URL", async () => {
    const res = await createServer(
      req("POST", { name: "x", url: "https://mcp.example.com", oauthTokenUrl: "https://10.0.0.5/token" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "url_host_forbidden" });
    expect(mocks.createMcpServer).not.toHaveBeenCalled();
  });

  it("encrypts the token it saves and returns no secret", async () => {
    const res = await createServer(req("POST", { name: "x", url: "https://mcp.example.com", authType: "bearer", authToken: "plain-secret" }));
    expect(res.status).toBe(201);
    const saved = mocks.createMcpServer.mock.calls[0][0];
    expect(saved.authToken).toMatch(/^quill-v1:/);
    expect(saved.authToken).not.toContain("plain-secret");
    const { server } = await res.json();
    expectNoSecrets(server);
    expect(server.hasAuthToken).toBe(true);
  });
});

describe("GET /api/mcp/servers and /api/mcp/servers/[id]", () => {
  it("lists servers without tokens, secrets or OAuth state", async () => {
    const { servers } = await (await listServers(req("GET"))).json();
    expect(servers).toHaveLength(1);
    expectNoSecrets(servers[0]);
  });

  it("returns one server without tokens, secrets or OAuth state", async () => {
    const { server } = await (await getServer(req("GET"), params)).json();
    expectNoSecrets(server);
    expect(server).toMatchObject({ hasAuthToken: true, hasOAuthClientSecret: true });
  });
});

describe("PATCH /api/mcp/servers/[id]", () => {
  it("refuses an internal server URL and an internal OAuth token URL", async () => {
    for (const body of [{ url: "https://127.0.0.1/" }, { oauthTokenUrl: "https://db.internal/token" }]) {
      const res = await updateServer(req("PATCH", body), params);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "url_host_forbidden" });
    }
    expect(mocks.updateMcpServerByUserId).not.toHaveBeenCalled();
  });

  it("encrypts a new token and returns no secret", async () => {
    const res = await updateServer(req("PATCH", { authToken: "new-secret" }), params);
    expect(res.status).toBe(200);
    expect(mocks.updateMcpServerByUserId.mock.calls[0][2].authToken).toMatch(/^quill-v1:/);
    expectNoSecrets((await res.json()).server);
  });
});

describe("POST /api/mcp/servers/[id]/connect", () => {
  it("goes through guardedFetch and never reaches an internal address", async () => {
    mocks.getMcpServerById.mockResolvedValue(row({ url: "https://169.254.169.254", authToken: null }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await connectServer(req("POST"), params);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "url_host_forbidden", status: "error" });
    expect(mocks.guardedFetch).toHaveBeenCalledWith("https://169.254.169.254/", expect.anything(), expect.anything());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.updateMcpServerByUserId.mock.calls.at(-1)?.[2]).toMatchObject({ status: "error" });
  });

  it("marks the server as failed when its token no longer decrypts", async () => {
    mocks.getMcpServerById.mockResolvedValue(row({ authToken: "quill-v1:broken:value:here" }));
    const res = await connectServer(req("POST"), params);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "mcp_token_unreadable", status: "error" });
    expect(mocks.updateMcpServerByUserId.mock.calls.at(-1)?.[2]).toMatchObject({ status: "error" });
    expect(mocks.guardedFetch).not.toHaveBeenCalled();
  });

  it("lists the tools over MCP with the decrypted token and stores them", async () => {
    const { encryptMcpAuthToken } = await import("@/lib/extensions/mcp-oauth");
    mocks.getMcpServerById.mockResolvedValue(
      row({ url: "https://93.184.216.34/mcp", authToken: encryptMcpAuthToken("s3cret") }),
    );
    const server = createFakeMcpServer({ tools: [{ name: "create_issue", description: "Create an issue" }] });
    vi.stubGlobal("fetch", vi.fn(server.handler));
    const res = await connectServer(req("POST"), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", tools: [{ toolName: "create_issue" }] });
    expect(server.calls[0]).toMatchObject({ method: "POST", rpcMethod: "initialize" });
    expect(server.calls.find((c) => c.rpcMethod === "tools/list")?.headers.authorization).toBe("Bearer s3cret");
    expect(mocks.replaceMcpToolsForServer).toHaveBeenCalledWith("srv-1", OWNER, [
      expect.objectContaining({ toolName: "create_issue", toolDescription: "Create an issue" }),
    ]);
    expect(mocks.updateMcpServerByUserId.mock.calls.at(-1)?.[2]).toMatchObject({ status: "connected", toolCount: 1 });
  });
});
