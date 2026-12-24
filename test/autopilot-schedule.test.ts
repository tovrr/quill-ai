import { describe, expect, it, vi } from "vitest";
import { computeNextRunAt, isScheduleDate, normalizeCronExpression } from "@/lib/extensions/autopilot";

const THURSDAY = new Date("2026-12-24T00:20:11.123Z");
const next = (cron: string, timezone?: string, after = THURSDAY) =>
  computeNextRunAt(cron, timezone, after).toISOString();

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

  it("logs the parser's error and returns a date that is not a schedule date when it finds none", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const date = computeNextRunAt("0 99 * * *", "UTC", THURSDAY);
    expect(date.toISOString()).toBe("2026-12-24T00:20:00.001Z");
    expect(isScheduleDate(date)).toBe(false);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      event: "autopilot.schedule.next_date_failed",
      cronExpression: "0 99 * * *",
    });
    log.mockRestore();
  });
});

describe("isScheduleDate", () => {
  it("tells a schedule date from an old one-hour date", () => {
    expect(isScheduleDate(computeNextRunAt("30 2 * * 0", "Europe/Brussels", THURSDAY))).toBe(true);
    expect(isScheduleDate(THURSDAY)).toBe(false);
  });
});

describe("normalizeCronExpression", () => {
  it("accepts a schedule that fires and refuses one that never does", () => {
    expect(normalizeCronExpression(" 0  9 * * 1-5 ")).toBe("0 9 * * 1-5");
    expect(normalizeCronExpression("0 99 * * *")).toBeNull();
    expect(normalizeCronExpression("0 0 30 2 *")).toBeNull();
  });
});
