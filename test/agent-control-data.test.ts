import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ where: [] as unknown[], order: [] as unknown[], set: [] as unknown[], rows: [] as unknown[][] }));

// Keeps the conditions of each query. Each one gives the next of `rows`.
vi.mock("@/db", () => {
  const query: Record<string, unknown> = {};
  query.orderBy = (order: unknown) => (mocks.order.push(order), query);
  query.values = (values: unknown) => (mocks.set.push(values), query);
  for (const step of ["select", "from", "leftJoin", "innerJoin", "limit", "returning", "update", "insert", "delete"]) query[step] = () => query;
  query.set = (values: unknown) => (mocks.set.push(values), query);
  query.where = (condition: unknown) => (mocks.where.push(condition), query);
  query.then = (done: (rows: unknown[]) => unknown) => Promise.resolve(mocks.rows.shift() ?? []).then(done);
  return { db: query };
});

import {
  answerAgentRequest,
  createAgentRequest,
  expireAgentRequest,
  hasWaitingRequest,
  listAgentsState,
  readAgentRequest,
  updateAgentControl,
} from "@/lib/data/agent-control";

const NOW = new Date("2026-12-25T12:00:00.000Z");
/** The conditions of the queries made, with their values in place: `"id" = r1 and …`. */
const conditions = () =>
  mocks.where.map((condition) => {
    const { sql, params } = new PgDialect().sqlToQuery(condition as SQL);
    return sql.replace(/\$(\d+)/g, (_, n) => String(params[Number(n) - 1])).replace(/"agent_request"\.|"user_api_key"\.|"agent_control"\./g, "");
  });
const at = "2026-12-25T12:00:00.000Z";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  mocks.where.length = mocks.order.length = mocks.set.length = mocks.rows.length = 0;
});

it("an answer is for the owner's own request, while it waits and before it expires", async () => {
  expect(await answerAgentRequest("r1", "u1", true)).toBeNull();
  expect(conditions()).toEqual([`("id" = r1 and "userId" = u1 and "status" = pending and "expiresAt" > ${at})`]);
  expect(mocks.set).toEqual([{ status: "approved" }]);
});

it("the folder is stored with the lines, and read back, also from a row without it", async () => {
  const request = { keyId: "k1", userId: "u1", sessionId: null, tool: "Bash", risks: ["delete"], lines: ["rm -rf *"] };
  mocks.rows.push([{ id: "r1" }], [{ id: "r2" }]);
  await createAgentRequest({ ...request, folder: "~/shop" });
  await createAgentRequest({ ...request, folder: null });
  const stored = mocks.set as { lines: unknown }[];
  expect(stored.map(({ lines }) => lines)).toEqual([{ folder: "~/shop", lines: ["rm -rf *"] }, ["rm -rf *"]]);
  expect(stored[0]).not.toHaveProperty("folder");
  mocks.rows.push([stored[0]], [stored[1]], [], [{ request: { ...stored[0], expiresAt: NOW }, agentName: "a" }]);
  expect(await answerAgentRequest("r1", "u1", true)).toMatchObject({ folder: "~/shop", lines: ["rm -rf *"] });
  expect(await answerAgentRequest("r2", "u1", true)).toMatchObject({ folder: null, lines: ["rm -rf *"] });
  expect((await listAgentsState("u1")).requests[0]).toMatchObject({ folder: "~/shop", lines: ["rm -rf *"] });
});

it("an agent reads the requests of its own key only", async () => {
  await readAgentRequest("r1", "k1");
  expect(conditions()).toEqual(['("id" = r1 and "keyId" = k1)']);
});

it("a request expires only when it still waits and its time is over", async () => {
  expect(await expireAgentRequest("r1")).toBe(false);
  expect(conditions()).toEqual([`("id" = r1 and "status" = pending and "expiresAt" <= ${at})`]);
});

it("the page lists the agents and the waiting requests of its user", async () => {
  await listAgentsState("u1");
  expect(conditions()).toEqual(['"userId" = u1', `("userId" = u1 and "status" = pending and "expiresAt" > ${at})`]);
  expect(new PgDialect().sqlToQuery(mocks.order[0] as SQL).sql).toBe('"user_api_key"."lastUsedAt" desc nulls last');
});

it("a waiting request counts for its key and its owner", async () => {
  expect(await hasWaitingRequest("k1", "u1")).toBe(false);
  expect(conditions()).toEqual([`("keyId" = k1 and "userId" = u1 and "status" = pending and "expiresAt" > ${at})`]);
});

it("changes nothing for a key that is not the user's", async () => {
  expect(await updateAgentControl("k1", "u2", { stopped: true })).toBe(false);
  expect(conditions()).toEqual(['("id" = k1 and "userId" = u2)']);
  expect(mocks.set).toEqual([]);
});

it("a stop refuses what waits, so that it does not run after Resume", async () => {
  mocks.rows.push([{ id: "k1" }], [{ keyId: "k1" }]);
  expect(await updateAgentControl("k1", "u1", { stopped: true })).toBe(true);
  expect(conditions().slice(1)).toEqual(['"keyId" = k1', '("keyId" = k1 and "status" = pending)']);
  expect(mocks.set).toEqual([{ stoppedAt: NOW }, { status: "denied" }]);
});
