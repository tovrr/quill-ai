import { drizzle } from "drizzle-orm/pg-proxy";
import { expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

vi.mock("@/db", () => ({ db: drizzle(async () => ({ rows: [] }), { schema }) }));

import { dueWorkflowsQuery } from "@/lib/autopilot/due-workflows";

it("gives each account one turn before any account gets a second, oldest first", () => {
  const { sql, params } = dueWorkflowsQuery(new Date("2027-01-04T09:00:00Z"), 5).toSQL();
  expect(sql).toMatch(/order by row_number\(\) OVER \(PARTITION BY .*"userId" ORDER BY .*"nextRunAt", .*"id"\), .*"nextRunAt" asc limit \$\d+$/);
  expect(params).toEqual(["active", "2027-01-04T09:00:00.000Z", 5]);
});
