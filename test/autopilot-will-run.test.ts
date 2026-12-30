import { expect, it } from "vitest";
import { willRun } from "@/lib/autopilot/pending-approvals";

it("shows a workflow as active unless it is paused or waits for an approval", () => {
  expect(willRun({ status: "active", lastRunStatus: null })).toBe(true);
  expect(willRun({ status: "active", lastRunStatus: "success" })).toBe(true);
  // A failure stops nothing: the next run starts.
  expect(willRun({ status: "active", lastRunStatus: "failed" })).toBe(true);
  expect(willRun({ status: "paused", lastRunStatus: "success" })).toBe(false);
  expect(willRun({ status: "paused", lastRunStatus: "refused" })).toBe(false);
});

it("shows it as paused after a refused run, and as active again once approved", () => {
  const refused = { status: "active", lastRunStatus: "refused" } as const;
  expect(willRun(refused)).toBe(false);
  // What an approval saves.
  expect(willRun({ ...refused, lastRunStatus: null })).toBe(true);
});
