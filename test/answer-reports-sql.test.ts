import { drizzle } from "drizzle-orm/pg-proxy";
import { expect, it, vi } from "vitest";

// The real query of countAnswerReports, up to the driver: only the database is replaced.
const run = vi.hoisted(() => vi.fn());
vi.mock("@/db", () => ({ db: drizzle(run) }));

import { countAnswerReports } from "@/lib/data/answer-reports";

it("counts the reports of a period by reason, and reads nothing else of them", async () => {
  // As the driver sends them: a count is a text.
  run.mockResolvedValue({ rows: [["other", "2"], ["sexual", "1"]] });
  const counts = await countAnswerReports(new Date("2026-12-30T06:00:00Z"), new Date("2026-12-30T12:00:00Z"));

  expect(counts).toEqual({ other: 2, sexual: 1 });
  expect(run).toHaveBeenCalledTimes(1);
  const [sql, params] = run.mock.calls[0];
  // The start is in the period, the end is in the next one. Neither "answer" nor "userId" is read.
  expect(sql).toBe(
    'select "reason", count(*) from "answer_report" ' +
      'where ("answer_report"."createdAt" >= $1 and "answer_report"."createdAt" < $2) group by "answer_report"."reason"',
  );
  expect(params).toEqual(["2026-12-30T06:00:00.000Z", "2026-12-30T12:00:00.000Z"]);
});
