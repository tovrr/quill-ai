import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ userId: "u0", saveMessage: vi.fn(), entitlement: null as object | null, fromSettings: false, saved: [] as Record<string, unknown>[] }));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => ({ user: { id: mocks.userId } }) } } }));
vi.mock("@/lib/auth/entitlements", () => ({
  isListedAsPaid: async () => mocks.fromSettings,
  resolveUserEntitlements: async () => ({ canUsePaidModes: mocks.entitlement !== null }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: async () => ({ id: "c1" }),
  getChatById: async () => undefined,
  getChatsByUserId: async () => [],
  getUserEntitlementByUserId: async () => mocks.entitlement,
  saveMessage: mocks.saveMessage,
  updateChatTitle: async () => {},
}));
vi.mock("@/lib/observability/persistent-metrics", () => ({ persistentMetricsService: { recordUserActivity: vi.fn() } }));
vi.mock("@/db", () => ({
  db: {
    query: { userApiKeys: { findFirst: async () => ({ id: "k1", userId: mocks.userId }) } },
    update: () => ({ set: () => ({ where: async () => {} }) }),
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        returning: async () => {
          mocks.saved.push(row);
          return [{ id: "s1", ...row }];
        },
      }),
    }),
  },
}));

import { POST as importGuest } from "@/app/api/chats/import-guest/route";
import { POST as ingest } from "@/app/api/missions/ingest/route";
import { POST as mcp } from "@/app/api/agent/mcp/route";
import { WRITE_LIMITS } from "@/lib/data/write-limits";

const request = (body: unknown) =>
  new NextRequest("http://localhost/api", { method: "POST", headers: { authorization: "Bearer qak_x" }, body: JSON.stringify(body) });
const messages = (count: number, content = "Hello") => Array.from({ length: count }, () => ({ role: "user", content }));
const session = { source: "agent", title: "Nightly run" };
const sendSession = (args: object) =>
  mcp(request({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "send_session", arguments: args } })).then((r) => r.json());

let user = 0;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = `writer-${++user}`;
  mocks.saved = [];
  mocks.entitlement = null;
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("import of a guest conversation", () => {
  it("saves a conversation, a few times a day for one account", async () => {
    for (let i = 0; i < WRITE_LIMITS.guestImport.perDay; i += 1) {
      expect((await importGuest(request({ messages: messages(20) }))).status).toBe(200);
    }
    const refused = await importGuest(request({ messages: messages(1) }));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mocks.saveMessage).toHaveBeenCalledTimes(20 * WRITE_LIMITS.guestImport.perDay);

    mocks.userId = `writer-${++user}`;
    expect((await importGuest(request({ messages: messages(1) }))).status).toBe(200);
  });

  it.each([
    ["Free", null, 20_000_000],
    ["a trial", { status: "active", plan: "trial", trialEndsAt: new Date(Date.now() + 86_400_000) }, 20_000_000],
    ["Pro", { status: "active", plan: "pro" }, 100_000_000],
  ])("gives its files the limit of the account: %s", async (_name, entitlement, maxBytes) => {
    mocks.entitlement = entitlement;
    const parts = [{ type: "file", url: "data:text/plain;base64,YQ==" }];
    expect((await importGuest(request({ messages: [{ role: "user", content: "", parts }] }))).status).toBe(200);
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ fileOwner: { userId: mocks.userId, maxBytes } }));
  });

  it("gives the files of a trial with access from the server's settings Pro's limit", async () => {
    mocks.entitlement = { status: "active", plan: "trial", trialEndsAt: new Date(Date.now() + 86_400_000) };
    mocks.fromSettings = true;
    await importGuest(request({ messages: [{ role: "user", content: "", parts: [{ type: "file", url: "data:text/plain;base64,YQ==" }] }] }));
    mocks.fromSettings = false;
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ fileOwner: { userId: mocks.userId, maxBytes: 100_000_000 } }));
  });

  it.each([
    ["too many messages", messages(201)],
    ["too much text", messages(1, "a".repeat(WRITE_LIMITS.guestImport.maxChars))],
  ])("saves nothing of %s", async (_name, list) => {
    expect((await importGuest(request({ messages: list }))).status).toBe(413);
    expect(mocks.saveMessage).not.toHaveBeenCalled();
  });
});

describe("sessions sent by an agent", () => {
  it("share one count a day between both routes", async () => {
    for (let i = 0; i < WRITE_LIMITS.agentSession.perDay; i += 1) {
      if (i % 2) expect((await ingest(request(session))).status).toBe(201);
      else expect((await sendSession(session)).result).toBeDefined();
    }
    const refused = await ingest(request(session));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await sendSession(session)).error.message).toMatch(/^Too many requests/);
    expect(mocks.saved).toHaveLength(WRITE_LIMITS.agentSession.perDay);
  });

  it("have a bounded size", async () => {
    const metadata = { log: "a".repeat(WRITE_LIMITS.agentSession.maxChars) };
    expect((await ingest(request({ ...session, metadata }))).status).toBe(413);
    expect((await sendSession({ ...session, metadata })).error.message).toBe("Too much data");
    expect(mocks.saved).toHaveLength(0);

    await ingest(request({ ...session, sourceId: "s".repeat(1000), metadata: { run: 1 } }));
    expect(mocks.saved[0]).toMatchObject({ sourceId: "s".repeat(255), metadata: { run: 1 } });
  });
});
