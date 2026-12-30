import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: mocks.signOut } }));

import { signOutToLogin } from "@/lib/auth/sign-out";
import { readDeviceAlerts, turnAlertsOff, turnAlertsOn } from "@/lib/push/device";

const calls: string[] = [];
/** What /api/me/push answers to each method. */
let answers: Record<string, { status?: number; body: unknown }>;
let subscription: { endpoint: string } | null;
const notification = { permission: "granted", requestPermission: async () => notification.permission };

const subscribed = (endpoint: string) => ({
  endpoint,
  toJSON: () => ({ endpoint }),
  unsubscribe: async () => {
    calls.push(`unsubscribe ${endpoint}`);
    subscription = null;
    return true;
  },
});
const registration = {
  pushManager: {
    getSubscription: async () => subscription,
    subscribe: async () => {
      calls.push("subscribe");
      return (subscription = subscribed("new"));
    },
  },
};
const serviceWorker = { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) };

function browser(navigator: object, window: object = { PushManager: {}, Notification: notification }) {
  vi.stubGlobal("navigator", { userAgent: "Android", maxTouchPoints: 5, ...navigator });
  vi.stubGlobal("window", { location: { assign: (page: string) => calls.push(`open ${page}`) }, ...window });
  vi.stubGlobal("Notification", notification);
}

beforeEach(() => {
  calls.length = 0;
  subscription = subscribed("old");
  notification.permission = "granted";
  answers = { GET: { body: { key: "k" } }, POST: { body: { on: true } }, PATCH: { body: { on: true } }, DELETE: { body: { on: false } } };
  mocks.signOut.mockReset().mockImplementation(async () => (calls.push("sign out"), { error: null }));
  vi.stubGlobal("fetch", async (_: string, { method }: { method: string }) => {
    calls.push(method);
    const { status = 200, body } = answers[method];
    return Response.json(body, { status });
  });
  browser({ serviceWorker });
});
afterEach(() => vi.unstubAllGlobals());

describe("signing out", () => {
  it("ends the alerts of this browser, whichever session turned them on", async () => {
    expect(await signOutToLogin()).toBe(true);
    expect(calls).toEqual(["sign out", "unsubscribe old", "open /login"]);
  });

  it("keeps them when the session did not end", async () => {
    mocks.signOut.mockResolvedValue({ error: { status: 500 } });
    expect(await signOutToLogin()).toBe(false);
    expect(calls).toEqual([]);
  });

  it("works in a browser without alerts, and when the browser does not answer", async () => {
    browser({}, {});
    expect(await signOutToLogin()).toBe(true);
    vi.useFakeTimers();
    browser({ serviceWorker: { getRegistration: () => new Promise(() => {}) } });
    const done = signOutToLogin();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await done).toBe(true);
    vi.useRealTimers();
  });
});

describe("this browser", () => {
  it("drops the alerts left by another account, and keeps its own", async () => {
    expect(await readDeviceAlerts()).toBe("on");
    answers.PATCH.body = { on: false };
    expect(await readDeviceAlerts()).toBe("off");
    expect(calls).toEqual(["PATCH", "PATCH", "unsubscribe old"]);
  });

  it("keeps the alerts when the server cannot say", async () => {
    answers.PATCH.status = 503;
    await expect(readDeviceAlerts()).rejects.toThrow();
    expect(calls).toEqual(["PATCH"]);
  });

  it("replaces an old subscription, and a read made meanwhile waits", async () => {
    const on = turnAlertsOn();
    await vi.waitFor(() => expect(calls).toContain("GET"));
    expect(await Promise.all([on, readDeviceAlerts()])).toEqual(["on", "on"]);
    expect(calls).toEqual(["GET", "unsubscribe old", "subscribe", "POST", "PATCH"]);
  });

  it("fails when the server did not save it, and asks nothing when the person refuses", async () => {
    answers.POST.status = 503;
    await expect(turnAlertsOn()).rejects.toThrow();
    notification.permission = "denied";
    calls.length = 0;
    expect(await turnAlertsOn()).toBe("blocked");
    expect(await readDeviceAlerts()).toBe("blocked");
    expect(calls).toEqual([]);
  });

  it("is turned off on the server and in the browser", async () => {
    expect(await turnAlertsOff()).toBe("off");
    expect(calls).toEqual(["DELETE", "unsubscribe old"]);
  });

  it("needs the home screen on an iPhone and an iPad, and says when it has no alerts", async () => {
    browser({ userAgent: "iPhone" }, {});
    expect(await readDeviceAlerts()).toBe("needs-home-screen");
    browser({ userAgent: "Macintosh", maxTouchPoints: 5 }, {});
    expect(await readDeviceAlerts()).toBe("needs-home-screen");
    browser({ userAgent: "Macintosh", maxTouchPoints: 0 }, {});
    expect(await readDeviceAlerts()).toBe("unsupported");
  });
});
