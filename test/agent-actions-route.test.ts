import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  rows: [] as unknown[],
  dbError: null as Error | null,
  query: { where: undefined as unknown, limit: undefined as unknown, ordered: false },
  afterTasks: [] as Array<() => unknown>,
  insert: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    mocks.afterTasks.push(task);
  },
}));
// A minimal Drizzle chain: select().from().where().orderBy().limit()
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (where: unknown) => {
          mocks.query.where = where;
          return {
            orderBy: () => {
              mocks.query.ordered = true;
              return {
                limit: async (limit: number) => {
                  mocks.query.limit = limit;
                  if (mocks.dbError) throw mocks.dbError;
                  return mocks.rows;
                },
              };
            },
          };
        },
      }),
    }),
  },
}));

import { GET } from "@/app/api/me/agent-actions/route";
import { databaseActionLogStore } from "@/lib/agent/action-log";
import { logAuditEvent } from "@/lib/data/audit-log";
import { AGENT_ACTIONS_EXPORT_LIMIT, listAgentActions } from "@/lib/data/agent-actions";

const ROW = {
  id: "r1",
  userId: "user-1",
  source: "chat",
  chatId: "chat-1",
  workflowId: null,
  requestId: null,
  action: "web_search",
  risk: "network",
  status: "executed",
  argsMasked: { q: "x" },
  error: null,
  durationMs: 1200,
  costUsd: null,
  createdAt: new Date("2026-12-18T10:00:00Z"),
  updatedAt: new Date("2026-12-18T10:00:01Z"),
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.getSession.mockReset();
  mocks.rows = [];
  mocks.dbError = null;
  mocks.query = { where: undefined, limit: undefined, ordered: false };
  mocks.afterTasks = [];
});

describe("GET /api/me/agent-actions", () => {
  it("refuses a request without a session", async () => {
    mocks.getSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mocks.query.limit).toBeUndefined();
  });

  it("answers 503 when the log cannot be read", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.dbError = new Error('relation "agent_action_log" does not exist');
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "The activity log is not available right now." });
  });

  it("returns the user's rows as a CSV download", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.rows = [ROW];
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="nirlo-agent-activity-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const lines = (await res.text()).trim().split("\r\n");
    expect(lines[0]).toBe("createdAt,source,action,risk,status,durationMs,costUsd,chatId,workflowId,arguments,error");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"web_search"');
    expect(mocks.query.limit).toBe(AGENT_ACTIONS_EXPORT_LIMIT);
  });
});

describe("listAgentActions", () => {
  it("reads the newest rows first, up to the limit", async () => {
    mocks.rows = [ROW];
    expect(await listAgentActions("user-1", 20)).toEqual([ROW]);
    expect(mocks.query.ordered).toBe(true);
    expect(mocks.query.limit).toBe(20);
    expect(mocks.query.where).toBeDefined();
  });

  it("returns null and logs only the error name when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.dbError = new Error("failed params: user-1, private text");
    expect(await listAgentActions("user-1", 20)).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private text");
  });
});

describe("logAuditEvent", () => {
  it("schedules the audit row with after(), so the write outlives the response", async () => {
    const insert = vi.spyOn(databaseActionLogStore, "insert").mockResolvedValue("row-1");
    logAuditEvent({ action: "skill.installed", userId: "user-1" });
    expect(mocks.afterTasks).toHaveLength(1);
    expect(insert).not.toHaveBeenCalled();
    await mocks.afterTasks[0]();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toMatchObject({ source: "audit", action: "skill.installed" });
  });
});
