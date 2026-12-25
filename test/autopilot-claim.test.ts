import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const sent = vi.hoisted(() => ({ rows: [] as unknown[][], queries: [] as { sql: string; params: unknown[] }[] }));

vi.mock("@/db", () => ({
  db: drizzle(
    async (sql, params) => {
      sent.queries.push({ sql, params });
      return { rows: sent.rows };
    },
    { schema },
  ),
}));

import { claimDueAutopilotWorkflow, unclaimAutopilotWorkflow } from "@/lib/data/db-helpers";

const NOW = new Date("2027-01-04T09:00:05Z");
const NEXT = new Date("2027-01-05T09:00:00Z");

beforeEach(() => {
  sent.queries = [];
  sent.rows = [["wf-1"]];
});

describe("claimDueAutopilotWorkflow", () => {
  it("moves the date in one statement, only while the workflow is active and still due", async () => {
    expect(await claimDueAutopilotWorkflow("wf-1", "owner-1", NOW, NEXT)).toEqual({ id: "wf-1" });
    expect(sent.queries).toHaveLength(1);
    const { sql, params } = sent.queries[0];
    const where = sql.slice(sql.indexOf(" where "));
    expect(where).toMatch(/"id" = \$\d+ and .*"userId" = \$\d+ and .*"status" = \$\d+ and .*"nextRunAt" <= \$\d+/);
    expect(params).toEqual([NEXT.toISOString(), expect.any(String), "wf-1", "owner-1", "active", NOW.toISOString()]);
  });

  it("answers null when no row is left to claim", async () => {
    sent.rows = [];
    expect(await claimDueAutopilotWorkflow("wf-1", "owner-1", NOW, NEXT)).toBeNull();
  });
});

describe("unclaimAutopilotWorkflow", () => {
  it("gives the date back in one statement, only while the claim still stands", async () => {
    await unclaimAutopilotWorkflow("wf-1", "owner-1", NEXT, NOW);
    expect(sent.queries).toHaveLength(1);
    const { sql, params } = sent.queries[0];
    const where = sql.slice(sql.indexOf(" where "));
    expect(where).toMatch(/"id" = \$\d+ and .*"userId" = \$\d+ and .*"nextRunAt" = \$\d+/);
    expect(params).toEqual([NOW.toISOString(), expect.any(String), "wf-1", "owner-1", NEXT.toISOString()]);
  });
});
