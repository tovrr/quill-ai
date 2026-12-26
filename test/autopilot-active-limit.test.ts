import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// The SQL is built by the real drizzle and its real Neon driver; only the call to the server is
// replaced. That simultaneous writes wait for each other can only be seen on a real Postgres.
type Query = { sql: string; params: unknown[] };
const sent = vi.hoisted(() => ({ transactions: [] as unknown[][], rows: [] as unknown[][] }));

vi.mock("@/db", () => {
  const client = Object.assign((sql: string, params: unknown[]) => ({ sql, params }), {
    transaction: async (queries: unknown[]) => {
      sent.transactions.push(queries);
      return queries.map((query) => ({ rows: (query as Query).sql.startsWith("update") ? sent.rows : [] }));
    },
  });
  return { db: drizzle(client as unknown as ReturnType<typeof neon<boolean, boolean>>, { schema }) };
});

import { activateAutopilotWorkflowByUserId, createAutopilotWorkflow } from "@/lib/data/db-helpers";

const INPUT = {
  userId: "owner-1",
  name: "Digest",
  prompt: "Summarize",
  cronExpression: "0 8 * * *",
  timezone: "UTC",
  mode: "observe",
  policyHash: "hash",
} as const;

/** The columns of autopilot_workflow, in the order drizzle asks for them. */
const ROW = ["wf-1", "owner-1", "Digest", "Summarize", "0 8 * * *", "UTC", "active", "observe", "hash", null, null, null, null, null];

const transaction = () => {
  expect(sent.transactions).toHaveLength(1);
  return sent.transactions[0] as Query[];
};

function expectLock(query: Query) {
  expect(query.sql).toContain("pg_advisory_xact_lock");
  expect(query.params).toEqual(["autopilot:active:owner-1"]);
}

/** Only the workflow of this owner, and only while they have fewer active workflows than the limit. */
function expectWriteWithinLimit(query: Query, workflowId: string, limit: number) {
  expect(query.sql).toMatch(/^update "autopilot_workflow" set .*"status" = \$\d+/);
  const where = query.sql.slice(query.sql.indexOf(" where "), query.sql.indexOf(" returning "));
  expect(where.replace(/"autopilot_workflow"\./g, "").replace(/\$\d+/g, "?")).toBe(
    ' where ("id" = ? and "userId" = ? and ("status" = ? or (select count(*) from "autopilot_workflow" where ("userId" = ? and "status" = ?)) < ?))',
  );
  expect(query.params.slice(-6)).toEqual([workflowId, "owner-1", "active", "owner-1", "active", limit]);
}

beforeEach(() => {
  sent.transactions = [];
  sent.rows = [ROW];
});

describe("writing a workflow as active", () => {
  it("resuming takes the lock of the account, then checks the limit in the write itself", async () => {
    const row = await activateAutopilotWorkflowByUserId("wf-1", "owner-1", { name: "New name" }, 3);
    expect(row).toMatchObject({ id: "wf-1", status: "active" });

    const queries = transaction();
    expect(queries).toHaveLength(2);
    expectLock(queries[0]);
    expectWriteWithinLimit(queries[1], "wf-1", 3);
    expect(queries[1].params).toContain("New name");
  });

  it("creating does the same in one transaction, and leaves nothing behind when refused", async () => {
    expect(await createAutopilotWorkflow(INPUT, 10)).toMatchObject({ id: "wf-1", status: "active" });

    const [lock, insert, activate, cleanup, ...rest] = transaction();
    expect(rest).toEqual([]);
    expectLock(lock);
    expect(insert.sql).toMatch(/^insert into "autopilot_workflow"/);
    expect(insert.params).toContain("paused");
    expect(insert.params).not.toContain("active");
    const id = insert.params[0] as string;
    expectWriteWithinLimit(activate, id, 10);
    expect(cleanup.sql).toMatch(/^delete from "autopilot_workflow" where .*"id" = \$1 and .*"status" = \$2/);
    expect(cleanup.params).toEqual([id, "paused"]);
  });

  it("answers null when the limit refuses the write", async () => {
    sent.rows = [];
    expect(await createAutopilotWorkflow(INPUT, 3)).toBeNull();
    expect(await activateAutopilotWorkflowByUserId("wf-1", "owner-1", {}, 3)).toBeNull();
  });
});
