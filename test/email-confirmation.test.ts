import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  createUserEntitlement: vi.fn(),
  getUserEntitlementByUserId: vi.fn(),
  getConfirmedEmailByUserId: vi.fn(),
  updateUserEntitlement: vi.fn(),
  isTrialUsed: vi.fn(),
}));
const pending = vi.hoisted(() => [] as Array<() => Promise<void>>);
const checkRateLimit = vi.hoisted(() => vi.fn());
const peekRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/db-helpers", () => db);
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void pending.push(task) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit, peekRateLimit }));

import { beforeConfirmationResend, MAX_EMAILS_PER_DAY, sendEmailConfirmation } from "@/lib/auth/email-confirmation";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { trialUsedKey } from "@/lib/auth/trial-used";
import { NEW_ACCOUNTS } from "@/lib/auth/sign-in-limits";
import { EMAILS_PER_DAY } from "@/lib/email/send";

const user = { userId: "u1", email: "ana@example.com" };
const fetchMock = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  pending.length = 0;
  vi.stubEnv("RESEND_API_KEY", "key");
  vi.stubEnv("EMAIL_FROM", "Nirlo <no-reply@example.com>");
  vi.stubEnv("BETTER_AUTH_URL", "https://nirlo.app");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("PAID_USER_EMAILS", "");
  vi.stubEnv("PAID_USER_IDS", "");
  vi.stubEnv("ALLOW_ALL_AUTH_MODES", "false");
  db.createUserEntitlement.mockImplementation(async (row) => row);
  vi.stubGlobal("fetch", fetchMock.mockResolvedValue(new Response("{}")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the free trial", () => {
  it("waits for the address to be confirmed, then lasts its 7 days", async () => {
    db.getConfirmedEmailByUserId.mockResolvedValue(null);
    expect(await resolveUserEntitlements(user)).toMatchObject({ canUsePaidModes: false, planLabel: "Free", confirmEmail: true });
    expect(db.createUserEntitlement).not.toHaveBeenCalled();

    db.getConfirmedEmailByUserId.mockResolvedValue(user.email);
    const after = await resolveUserEntitlements(user);
    expect(after).toMatchObject({ canUsePaidModes: true, trialDaysLeft: 7 });
    expect(after.confirmEmail).toBeUndefined();
  });

  it("is given once per address", async () => {
    db.getConfirmedEmailByUserId.mockResolvedValue(" Ana@Example.com");
    db.isTrialUsed.mockImplementation(async (key) => key === trialUsedKey("ana@example.com"));
    db.createUserEntitlement.mockImplementation(async (row) => ({ trialStartedAt: null, trialEndsAt: null, ...row }));
    const result = await resolveUserEntitlements(user);
    expect(result).toEqual({ canUsePaidModes: false, planLabel: "Free", source: "db", trialUsed: true });
    expect(db.createUserEntitlement).toHaveBeenCalledExactlyOnceWith({ userId: "u1", plan: "free", status: "expired" });
  });

  it("is neither given nor refused for good while the database does not say", async () => {
    db.getConfirmedEmailByUserId.mockResolvedValue(user.email);
    db.isTrialUsed.mockRejectedValue(new Error("database down"));
    expect((await resolveUserEntitlements(user)).canUsePaidModes).toBe(false);
    expect(db.createUserEntitlement).not.toHaveBeenCalled();
  });

  it("is remembered without the address, and differently with another secret", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "one");
    const key = trialUsedKey("ana@example.com");
    expect(key).toMatch(/^trial-used:[0-9a-f]{64}$/);
    vi.stubEnv("BETTER_AUTH_SECRET", "two");
    expect(trialUsedKey("ana@example.com")).not.toBe(key);
  });

  it("goes on for an account that already has it", async () => {
    db.getConfirmedEmailByUserId.mockResolvedValue(null);
    db.getUserEntitlementByUserId.mockResolvedValue({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 86_400_000) });
    const result = await resolveUserEntitlements(user);
    expect(result.canUsePaidModes).toBe(true);
    expect(result.confirmEmail).toBeUndefined();
  });

  it.each(["RESEND_API_KEY", "BETTER_AUTH_URL"])("waits for nothing when no link can be sent, without %s", async (name) => {
    vi.stubEnv(name, "");
    expect((await resolveUserEntitlements(user)).canUsePaidModes).toBe(true);
    expect(db.getConfirmedEmailByUserId).not.toHaveBeenCalled();
  });
});

describe("sendEmailConfirmation", () => {
  const send = async (id = "u1", ip = "203.0.113.5") => {
    await sendEmailConfirmation({
      user: { id, email: "ana@example.com" },
      token: "tok",
      origin: "https://nirlo.app",
      request: new Request("https://nirlo.app", { headers: { "x-forwarded-for": ip } }),
    });
    for (const task of pending.splice(0)) await task();
  };

  const NOTICE = "support@nirlo.app";
  const sentTo = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).to[0] as string);
  const toPeople = () => sentTo().filter((to) => to !== NOTICE);

  const countLimits = () => {
    const counts = new Map<string, number>();
    checkRateLimit.mockImplementation(async ({ key, max }: { key: string; max: number }) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { allowed: counts.get(key)! <= max, remaining: Math.max(0, max - counts.get(key)!) };
    });
    return counts;
  };

  it("sends the link of the confirmation page", async () => {
    checkRateLimit.mockResolvedValue({ allowed: true });
    await send();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toContain("https://nirlo.app/verify-email#token=tok");
    expect(checkRateLimit.mock.calls.map(([limit]) => limit.key)).toEqual([
      "email-confirmation:u1",
      "email-confirmation-ip:203.0.113.5",
      `email-confirmation-day:${new Date().toISOString().slice(0, 10)}`,
    ]);
  });

  it("stops at the limit of the network address", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    checkRateLimit.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false });
    await send();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reaches every account that one network may create, twice, and none more than 3 times an hour", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const counts = countLimits();
    for (let n = 0; n < 2 * NEW_ACCOUNTS.max; n++) await send(`u${n % NEW_ACCOUNTS.max}`);
    expect(toPeople()).toHaveLength(2 * NEW_ACCOUNTS.max);
    await send("one more");
    expect(toPeople()).toHaveLength(2 * NEW_ACCOUNTS.max);

    counts.clear();
    fetchMock.mockClear();
    for (let n = 0; n < 5; n++) await send();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("tells us once a day when a fifth of the emails is left, without the address of a person", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    countLimits();
    const at = MAX_EMAILS_PER_DAY - MAX_EMAILS_PER_DAY / 5;
    for (let n = 1; n < at; n++) await send(`u${n}`, `203.0.113.${n}`);
    expect(sentTo()).not.toContain(NOTICE);
    for (let n = at; n <= EMAILS_PER_DAY; n++) await send(`u${n}`, `203.0.113.${n}`);
    expect(sentTo().filter((to) => to === NOTICE)).toHaveLength(1);
    expect(sentTo().indexOf(NOTICE)).toBe(at);
    const { text, html } = JSON.parse(fetchMock.mock.calls[at][1].body);
    expect(text).toContain("56 e-mails de confirmation sont partis aujourd’hui, sur 70.");
    expect(text + html).not.toContain("ana@example.com");
  });

  it("tells us even when the email of the person is refused", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response("", { status: 422 }));
    checkRateLimit.mockResolvedValue({ allowed: true, remaining: MAX_EMAILS_PER_DAY / 5 });
    await send();
    expect(sentTo()).toEqual(["ana@example.com", NOTICE]);
    expect(JSON.stringify(log.mock.calls)).toContain("email_refused_422");
  });

  it("has a count of its own for each day, in UTC", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ now: new Date("2027-01-04T22:00:00Z"), toFake: ["Date"] });
    try {
      countLimits();
      for (let n = 0; n < EMAILS_PER_DAY; n++) await send(`u${n}`, `203.0.113.${n}`);
      expect(MAX_EMAILS_PER_DAY).toBe(EMAILS_PER_DAY - 30);
      expect(toPeople()).toHaveLength(MAX_EMAILS_PER_DAY);
      vi.setSystemTime(new Date("2027-01-05T00:00:01Z"));
      await send("next", "203.0.113.200");
      expect(toPeople()).toHaveLength(MAX_EMAILS_PER_DAY + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a link asked for again", () => {
  const resend = () => beforeConfirmationResend({ path: "/send-verification-email" });

  it("is refused, with the reason, once the emails of the day are sent", async () => {
    peekRateLimit.mockResolvedValue({ remaining: 0 });
    await expect(resend()).rejects.toMatchObject({
      status: "TOO_MANY_REQUESTS",
      body: { message: "We cannot send more confirmation emails today. Try again tomorrow." },
    });
    expect(peekRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ key: `email-confirmation-day:${new Date().toISOString().slice(0, 10)}`, max: MAX_EMAILS_PER_DAY }),
    );
  });

  it("is accepted before that, or when the count cannot be read", async () => {
    peekRateLimit.mockResolvedValueOnce({ remaining: 1 }).mockResolvedValueOnce(null);
    await resend();
    await resend();
    expect(peekRateLimit).toHaveBeenCalledTimes(2);
  });

  it("leaves the other requests alone", async () => {
    await beforeConfirmationResend({ path: "/sign-up/email" });
    expect(peekRateLimit).not.toHaveBeenCalled();
  });
});
