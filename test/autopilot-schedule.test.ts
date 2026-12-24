import { describe, expect, it } from "vitest";
import { computeNextRunAt, normalizeCronExpression, scheduledRunAt } from "@/lib/extensions/autopilot";

const THURSDAY = new Date("2026-12-24T00:20:11.123Z");
const next = (cron: string, timezone?: string, after = THURSDAY) =>
  computeNextRunAt(cron, timezone, after)?.toISOString() ?? null;

describe("computeNextRunAt", () => {
  it("follows the cron expression", () => {
    expect(next("0 0 * * *")).toBe("2026-12-25T00:00:00.000Z");
    expect(next("0 0 * * 1")).toBe("2026-12-28T00:00:00.000Z");
    expect(next("0 9 1 * *")).toBe("2027-01-01T09:00:00.000Z");
    expect(next("0 */6 * * *")).toBe("2026-12-24T06:00:00.000Z");
  });

  it("reads the hour in the workflow's timezone, across the change to summer time", () => {
    expect(next("0 9 * * *", "Europe/Brussels")).toBe("2026-12-24T08:00:00.000Z");
    expect(next("0 9 * * *", "Europe/Brussels", new Date("2027-03-28T12:00:00Z"))).toBe("2027-03-29T07:00:00.000Z");
  });

  it("never returns the reference time itself", () => {
    expect(next("0 0 * * 1", "UTC", new Date("2026-12-28T00:00:00Z"))).toBe("2027-01-04T00:00:00.000Z");
  });

  it("gives no date, instead of a guess, when the expression never fires", () => {
    expect(next("0 99 * * *")).toBeNull();
    expect(next("0 0 30 2 *")).toBeNull();
    expect(next("not a cron")).toBeNull();
  });
});

describe("scheduledRunAt", () => {
  it("keeps a date that is on the schedule and moves one that is not", () => {
    const monday = new Date("2026-12-28T00:00:00Z");
    expect(scheduledRunAt("0 0 * * 1", "UTC", monday)).toEqual(monday);
    expect(scheduledRunAt("0 0 * * 1", "UTC", THURSDAY)).toEqual(monday);
  });
});

describe("normalizeCronExpression", () => {
  it("accepts a schedule that fires and refuses one that never does", () => {
    expect(normalizeCronExpression(" 0  9 * * 1-5 ")).toBe("0 9 * * 1-5");
    expect(normalizeCronExpression("0 99 * * *")).toBeNull();
    expect(normalizeCronExpression("0 0 30 2 *")).toBeNull();
  });
});
