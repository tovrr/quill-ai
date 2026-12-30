import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countAnswerReports: vi.fn(),
  isEmailConfigured: vi.fn(),
  sendEmail: vi.fn(),
  checkRateLimit: vi.fn(),
  releaseRateLimit: vi.fn(),
}));
vi.mock("@/lib/data/answer-reports", () => ({ countAnswerReports: mocks.countAnswerReports }));
vi.mock("@/lib/email/send", () => ({ isEmailConfigured: mocks.isEmailConfigured, sendEmail: mocks.sendEmail }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  releaseRateLimit: mocks.releaseRateLimit,
}));

import { sendAnswerReportNotice } from "@/lib/email/answer-report-notice";

const at = (time: string) => new Date(`2026-12-30T${time}Z`);

describe("the email about reported answers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isEmailConfigured.mockReturnValue(true);
    mocks.countAnswerReports.mockResolvedValue({ other: 2, sexual: 1 });
    const used = new Set<string>();
    mocks.checkRateLimit.mockImplementation(async ({ key }) => ({ allowed: !used.has(key) && !!used.add(key) }));
    mocks.releaseRateLimit.mockImplementation(async (key) => void used.delete(key));
  });

  it("groups the reports of the last six full hours, and leaves once", async () => {
    for (const time of ["12:00:20", "13:00:20", "17:59:59"]) await sendAnswerReportNotice(at(time));
    expect(mocks.countAnswerReports).toHaveBeenCalledWith(at("06:00:00"), at("12:00:00"));
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "support@nirlo.app",
        subject: "Alerte automatique de nirlo.app : 3 réponses signalées",
        text: expect.stringContaining("Contenu sexuel (1), Autre chose (2)."),
      }),
    );
    await sendAnswerReportNotice(at("18:00:20"));
    expect(mocks.countAnswerReports).toHaveBeenLastCalledWith(at("12:00:00"), at("18:00:00"));
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
  });

  it("sends nothing without a report or without the email service", async () => {
    mocks.countAnswerReports.mockResolvedValue({});
    await sendAnswerReportNotice();
    mocks.isEmailConfigured.mockReturnValue(false);
    await sendAnswerReportNotice();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
  });

  it("tries again the next hour after a failure, and never stops the cron", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.sendEmail.mockRejectedValueOnce(new Error("email_refused_500"));
    await sendAnswerReportNotice(at("12:00:20"));
    await sendAnswerReportNotice(at("13:00:20"));
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    mocks.countAnswerReports.mockRejectedValueOnce(new Error("Failed query"));
    await expect(sendAnswerReportNotice(at("18:00:20"))).resolves.toBeUndefined();
    expect(warn).toHaveBeenLastCalledWith('{"event":"answer_report.notice_failed","error":"Error"}');
    warn.mockRestore();
  });
});
