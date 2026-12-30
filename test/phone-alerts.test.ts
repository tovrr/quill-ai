import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  save: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
  forget: vi.fn(),
  targets: vi.fn(),
  send: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => ({ value: "fr" }) }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.limit }));
vi.mock("@/lib/data/push-subscriptions", () => ({
  savePushSubscription: mocks.save,
  refreshPushSubscription: mocks.refresh,
  deletePushSubscription: mocks.remove,
  forgetPushEndpoint: mocks.forget,
  listPushTargets: mocks.targets,
}));
vi.mock("@/lib/push/web-push", async (original) => ({
  ...(await original<typeof import("@/lib/push/web-push")>()),
  sendPush: mocks.send,
}));

import { DELETE, PATCH, POST } from "@/app/api/me/push/route";
import { deviceAlertsView } from "@/components/settings/DeviceAlerts";
import { agentRequestAlert, alertText, autopilotAlert, sendAlert } from "@/lib/push/alerts";

const endpoint = "https://fcm.googleapis.com/fcm/send/secret-address";
const keys = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const device = (n: number, locale = "en") => ({ endpoint: `${endpoint}-${n}`, ...keys, locale });
const json = (body: unknown) => new Request("https://nirlo.app/api/me/push", { method: "POST", body: JSON.stringify(body) });
const workflow = { id: "w1", name: "Weekly update" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "u1" }, session: { id: "s1" } });
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.targets.mockResolvedValue([]);
  mocks.send.mockResolvedValue(201);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("/api/me/push", () => {
  it("ties the browser to the session that turned the alerts on", async () => {
    const response = await POST(json({ endpoint, expirationTime: null, keys }));
    expect(await response.json()).toEqual({ on: true });
    expect(mocks.save).toHaveBeenCalledWith({ endpoint, ...keys }, "s1", "fr");
    // Chrome on Android hides a first alert of that kind as spam: the settings page confirms instead.
    expect(mocks.targets).not.toHaveBeenCalled();
  });

  it("is for a signed-in user, and only for the push service of a browser", async () => {
    expect((await POST(json({ endpoint: "https://169.254.169.254/", keys }))).status).toBe(422);
    expect((await POST(json({ endpoint, keys: { ...keys, auth: "x" } }))).status).toBe(422);
    mocks.limit.mockResolvedValue({ allowed: false });
    expect((await POST(json({ endpoint, keys }))).status).toBe(429);
    mocks.session.mockResolvedValue(null);
    for (const route of [POST, PATCH, DELETE]) expect((await route(json({ endpoint, keys }))).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("answers 503 while the table is missing", async () => {
    mocks.save.mockRejectedValue(new Error("relation does not exist"));
    expect((await POST(json({ endpoint, keys }))).status).toBe(503);
  });

  it("reads and turns off the user's own browser", async () => {
    mocks.refresh.mockResolvedValue(false);
    expect(await (await PATCH(json({ endpoint }))).json()).toEqual({ on: false });
    expect(mocks.refresh).toHaveBeenCalledWith(endpoint, "u1", "s1", "fr");
    expect((await DELETE(json({ endpoint }))).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(endpoint, "u1");
  });
});

describe("the text of an alert", () => {
  const read = (run: Parameters<typeof autopilotAlert>[1], locale: "en" | "fr" = "en") => JSON.parse(alertText(autopilotAlert(workflow, run), locale));

  it("says how the run ended and opens the right page", () => {
    expect(read({ status: "success", mode: "active", chatId: "c1" })).toEqual({
      title: '"Weekly update" is done',
      body: "The result is in your chats.",
      url: "/agent?chat=c1",
      tag: "autopilot-w1",
    });
    expect(read({ status: "success", mode: "active" })).toMatchObject({ body: "The result is in the run history.", url: "/autopilot" });
    expect(read({ status: "success", mode: "observe" })).toMatchObject({ title: '"Weekly update": dry run complete', body: "The result is in Autopilot, where you can turn it on.", url: "/autopilot" });
    expect(read({ status: "failed", mode: "active" })).toMatchObject({ title: '"Weekly update" failed', url: "/autopilot" });
    expect(read({ status: "refused", mode: "active" }, "fr")).toMatchObject({ title: "«\u00a0Weekly update\u00a0» est en pause", body: "La raison est dans Approbations.", url: "/approvals" });
  });

  it("cuts a very long name: the push services refuse a long message", () => {
    const text = alertText(autopilotAlert({ id: "w1", name: "é".repeat(5_000) }, { status: "failed", mode: "active" }), "fr");
    expect(Buffer.byteLength(text)).toBeLessThan(1_000);
  });

  it("keeps an approval of Claude Code no longer than the request itself", () => {
    expect(agentRequestAlert("r1")).toMatchObject({ ttlSeconds: 300, urgent: true, url: "/approvals" });
  });
});

describe("sendAlert", () => {
  const alert = agentRequestAlert("r1");

  it("reaches every device in its language, and forgets those that are gone", async () => {
    mocks.targets.mockResolvedValue([device(1), device(2, "fr"), device(3)]);
    mocks.send.mockResolvedValueOnce(201).mockResolvedValueOnce(410).mockRejectedValueOnce(new Error("timeout"));
    await sendAlert("u1", alert);
    expect(mocks.targets).toHaveBeenCalledWith("u1");
    expect(mocks.send.mock.calls.map(([, text]) => JSON.parse(text as string).title)).toEqual([
      "Claude Code asks for your approval",
      "Claude Code demande votre accord",
      "Claude Code asks for your approval",
    ]);
    expect(mocks.forget.mock.calls).toEqual([[`${endpoint}-2`]]);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret-address");
  });

  it("forgets a device made with an older key, and keeps one whose push service fails for a while", async () => {
    mocks.targets.mockResolvedValue([device(1), device(2), device(3)]);
    mocks.send.mockResolvedValueOnce(403).mockResolvedValueOnce(429).mockResolvedValueOnce(503);
    await sendAlert("u1", alert);
    expect(mocks.forget.mock.calls).toEqual([[`${endpoint}-1`]]);
  });

  it("never throws", async () => {
    mocks.targets.mockRejectedValue(new Error("no table"));
    await expect(sendAlert("u1", alert)).resolves.toBeUndefined();
  });
});

it("the setting says what to do where alerts cannot be turned on", () => {
  expect(deviceAlertsView("off", false, false).canChange).toBe(true);
  expect(deviceAlertsView("on", false, false).hint).toContain("Alerts are on.");
  expect(deviceAlertsView(null, false, false).canChange).toBe(false);
  expect(deviceAlertsView("blocked", false, false).canChange).toBe(false);
  expect(deviceAlertsView("needs-home-screen", false, false).hint).toContain("Home Screen");
  expect(deviceAlertsView("unsupported", true, false).hint).toContain("nirlo.app");
  expect(deviceAlertsView("on", false, true)).toEqual({ hint: "Alerts could not be changed. Please try again.", canChange: true });
});
