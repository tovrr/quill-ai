import { getTableConfig } from "drizzle-orm/pg-core";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  checkRateLimit: vi.fn(),
  values: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
  scheduleErrorReport: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/observability/logging", async (original) => ({
  ...(await original<object>()),
  scheduleErrorReport: mocks.scheduleErrorReport,
}));
vi.mock("@/db", () => ({
  db: {
    insert: () => ({ values: mocks.values }),
    delete: () => ({
      where: (condition: unknown) => {
        mocks.where(condition);
        return { returning: mocks.returning };
      },
    }),
  },
}));

import { POST } from "@/app/api/answer-report/route";
import PrivacyPage from "@/app/privacy/page";
import { answerReports } from "@/db/schema";
import { ANSWER_REPORT_RETENTION_DAYS, REPORTED_ANSWER_MAX_CHARS } from "@/lib/chat/answer-report";
import { answerReportsCutoff, purgeOldAnswerReports } from "@/lib/data/answer-reports";
import { renderToStaticMarkup } from "react-dom/server";

const post = (body: unknown, ip = "203.0.113.7") =>
  POST(
    new Request("http://localhost/api/answer-report", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const content = { reason: "misleading", answer: "A false claim." };
const report = { ...content, signedIn: true };
const guestReport = { ...content, signedIn: false };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "u1" } });
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  mocks.values.mockResolvedValue(undefined);
});

describe("POST /api/answer-report", () => {
  it("saves the answer, the reason and the account, and nothing else that is sent", async () => {
    expect((await post({ ...report, userId: "someone-else", chat: "the rest" })).status).toBe(201);
    expect(mocks.values).toHaveBeenCalledWith({ ...content, userId: "u1", createdAt: expect.any(Date) });
  });

  it("works without an account, limited by address", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect((await post(guestReport)).status).toBe(201);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "report:ip:203.0.113.7" }));
  });

  it.each([
    ["unknown reason", { ...report, reason: "boring" }],
    ["empty answer", { ...report, answer: "  " }],
    ["answer too long", { ...report, answer: "a".repeat(REPORTED_ANSWER_MAX_CHARS + 1) }],
    ["not JSON", "{"],
  ])("refuses a bad report: %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it.each([
    ["a user told that no account ID is sent", { user: { id: "u1" } }, guestReport, true],
    ["a guest told that an account ID is sent", null, report, false],
  ])("saves nothing for %s, and says which is true", async (_name, session, body, signedIn) => {
    mocks.getSession.mockResolvedValue(session);
    const response = await post(body);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ signedIn });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  describe("without an account", () => {
    const keys = () => mocks.checkRateLimit.mock.calls.map(([{ key }]) => key as string);
    const refuse = (prefix: string, more = {}) =>
      mocks.checkRateLimit.mockImplementation(async ({ key }) => ({ allowed: !key.startsWith(prefix), retryAfterSeconds: 60, ...more }));
    beforeEach(() => mocks.getSession.mockResolvedValue(null));

    it("limits one network to 5 a day; past it, nothing counts in the common limit", async () => {
      refuse("report:guest-day:");
      const response = await post(guestReport);
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ wait: "tomorrow" });
      expect(mocks.checkRateLimit).toHaveBeenLastCalledWith({ key: "report:guest-day:203.0.113.7", max: 5, windowMs: 86_400_000 });
      expect(keys()).not.toContain("report:guests");
      expect(mocks.values).not.toHaveBeenCalled();
    });

    it("groups the IPv6 addresses of one network, like new accounts", async () => {
      for (const ip of ["2001:db8:1:100::1", "2001:db8:1:1ff::1", "2001:db8:1:200::1"]) await post(guestReport, ip);
      const [first, second, other] = keys().filter((key) => key.startsWith("report:guest-day:"));
      expect(second).toBe(first);
      expect(other).not.toBe(first);
    });

    it("warns when the common limit refuses, without any data", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      refuse("report:guests");
      const response = await post(guestReport);
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ wait: "tomorrow" });
      expect(warn.mock.calls).toEqual([['{"event":"answer_report.guests_limited"}']]);
      expect(mocks.values).not.toHaveBeenCalled();

      // The counter did not answer: the limit is not reached.
      warn.mockClear();
      refuse("report:guests", { unavailable: true });
      expect(await (await post(guestReport)).json()).toMatchObject({ wait: null });
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it("leaves signed-in users out of both limits", async () => {
      mocks.getSession.mockResolvedValue({ user: { id: "u1" } });
      expect((await post(report)).status).toBe(201);
      expect(keys()).toEqual(["report:user:u1"]);
    });
  });

  it.each([
    ["the limit of the hour is reached", {}, "later"],
    ["the counter does not answer", { unavailable: true }, null],
  ])("refuses a report when %s", async (_name, more, wait) => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60, ...more });
    const response = await post(report);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ wait });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("says so when the report is not saved, without the answer in the error", async () => {
    mocks.values.mockRejectedValue(new Error(`Failed query, params: ${report.answer}`));
    expect((await post(report)).status).toBe(503);
    expect(String(mocks.scheduleErrorReport.mock.calls[0][0].error)).not.toContain(report.answer);
  });

  it("does not save a signed-in user's report as a guest's when the session check fails", async () => {
    mocks.getSession.mockRejectedValue(new Error("database down"));
    expect((await post(report)).status).toBe(503);
    expect(mocks.values).not.toHaveBeenCalled();
  });
});

describe("how long a report is kept", () => {
  it("is what the privacy page says", () => {
    expect(ANSWER_REPORT_RETENTION_DAYS).toBe(90);
    expect(renderToStaticMarkup(PrivacyPage())).toContain("Reports are deleted with your account, and after 90 days at most.");
    const [key] = getTableConfig(answerReports).foreignKeys;
    expect(key.onDelete).toBe("cascade");
  });

  it("purges older reports and never throws", async () => {
    const now = new Date("2026-12-26T12:00:00.000Z");
    expect(answerReportsCutoff(now).toISOString()).toBe("2026-09-27T12:00:00.000Z");
    mocks.returning.mockResolvedValue([{ id: "a" }]);
    await expect(purgeOldAnswerReports(now)).resolves.toBe(1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.returning.mockRejectedValue(new Error("secret-xyz"));
    await expect(purgeOldAnswerReports(now)).resolves.toBeNull();
    expect(String(warn.mock.calls[0][0])).not.toContain("secret-xyz");
  });

  it("has a script that creates the columns and indexes of the schema", () => {
    const script = readFileSync("src/db/migrations/2026-12-26-answer-report.sql", "utf8");
    const { columns, indexes } = getTableConfig(answerReports);
    for (const column of columns) expect(script).toContain(`"${column.name}" ${column.getSQLType()}`);
    for (const index of indexes) expect(script).toContain(`"${index.config.name}"`);
  });
});
