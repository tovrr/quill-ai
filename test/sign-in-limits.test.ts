import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Loaded here, once, so that their slow first import is not on the time of the first test.
import "better-auth";
import "better-auth/adapters/memory";
import "better-auth/plugins/one-time-token";

const store = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));
// Read once by Better Auth, which counts nothing outside production.
vi.hoisted(() => vi.stubEnv("NODE_ENV", "production"));
const shared = vi.hoisted(() => ({ counts: new Map<string, number>(), down: false, onRelease: () => {} }));

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter(store.tables) };
});
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/account/deletion", () => ({ beforeAccountDeletion: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({ deleteApiKeysOfUser: vi.fn(), deleteVerificationsOfUser: vi.fn(), markEmailVerified: async () => {} }));
const sendPasswordReset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/password-reset", () => ({ RESET_LINK_SECONDS: 3600, sendPasswordReset }));
vi.mock("@/lib/auth/email-confirmation", () => ({ CONFIRM_LINK_SECONDS: 86400, beforeConfirmationResend: vi.fn(), sendEmailConfirmation: vi.fn() }));
vi.mock("@/lib/email/send", () => ({ isEmailConfigured: () => true }));
// The counter that every instance shares.
vi.mock("@/lib/observability/rate-limit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/observability/rate-limit")>();
  return {
    ...real,
    checkRateLimit: async ({ key, max }: { key: string; max: number }) => {
      if (shared.down) return { allowed: false, limit: max, remaining: 0, retryAfterSeconds: 900, unavailable: true };
      const count = (shared.counts.get(key) ?? 0) + 1;
      shared.counts.set(key, count);
      return { allowed: count <= max, limit: max, remaining: Math.max(0, max - count), retryAfterSeconds: 900 };
    },
    releaseRateLimit: async (key: string) => {
      shared.counts.delete(key);
      shared.onRelease();
      await real.releaseRateLimit(key);
    },
  };
});

const SITE = "https://nirlo.app";
const email = "ana@example.com";
const password = "a-long-password";
const accountKey = `auth:account:${createHash("sha256").update(email).digest("hex")}`;

type Send = Awaited<ReturnType<typeof startServer>>;

/** A new instance of the server: nothing in memory, the same shared counters. */
async function startServer() {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  const { auth } = await import("@/lib/auth/server");
  return (path: string, body?: object, ip = "203.0.113.1", cookie = "") =>
    auth.handler(
      new Request(`${SITE}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", origin: SITE, "x-forwarded-for": ip, cookie },
        body: body && JSON.stringify(body),
      }),
    );
}

beforeEach(() => {
  for (const table of ["user", "session", "account", "verification"]) store.tables[table] = [];
  shared.counts.clear();
  shared.down = false;
  shared.onRelease = () => {};
  vi.stubEnv("BETTER_AUTH_SECRET", "k9Vw2Qm7Zx4Lr8Tn1Yb6Hc3Jd5Fg0PsAeUiOq");
  vi.stubEnv("BETTER_AUTH_URL", SITE);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("sign-in limits", () => {
  it("counts the tries of one network across the instances", async () => {
    const statuses: number[] = [];
    for (let instance = 0; instance < 3; instance += 1) {
      const send = await startServer();
      if (instance === 1) shared.counts.set("auth:203.0.113.1|/sign-in/email", 53);
      for (let i = 0; i < 4; i += 1) {
        statuses.push((await send("/sign-in/email", { email: `${instance}-${i}@example.com`, password: "wrong-one" })).status);
      }
    }
    expect(statuses).toEqual([...Array(11).fill(401), 429]);
  }, 30_000);

  const signIn = (send: Send, ip: string, given = "wrong-one") => send("/sign-in/email", { email, password: given }, ip);
  const signUp = (send: Send, address: string, ip?: string) => send("/sign-up/email", { email: address, password, name: "Ana" }, ip);

  it("lets the owner in while another network tries passwords", async () => {
    const send = await startServer();
    await signUp(send, email);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      statuses.push((await send("/sign-in/email", { email: i % 2 ? email : "ANA@Example.com", password: "wrong-one" }, "198.51.100.1")).status);
    }
    expect(statuses).toEqual([...Array(10).fill(401), 429, 429]);
    const refused = await signIn(send, "198.51.100.1", password);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("x-retry-after")).toBe("900");
    expect((await signIn(send, "203.0.113.1", password)).status).toBe(200);
    expect([...shared.counts.keys()].join()).not.toMatch(/ana@example/i);
  }, 30_000);

  it("stops the tries on one account past the count of all networks", async () => {
    const send = await startServer();
    for (let i = 0; i < 12; i += 1) await signIn(send, "198.51.100.1");
    // What this network was refused is not counted for the account.
    expect(shared.counts.get(accountKey)).toBe(10);
    shared.counts.set(accountKey, 99);
    expect((await signIn(send, "198.51.100.2")).status).toBe(401);
    expect((await signIn(send, "198.51.100.50")).status).toBe(429);
    expect((await send("/sign-in/email", { email: "bob@example.com", password: "wrong-one" }, "198.51.100.50")).status).toBe(401);
  }, 30_000);

  /** The cookies that a browser keeps from an answer. */
  const kept = (answer: Response) => answer.headers.getSetCookie().map((line) => line.split(";")[0]).filter((pair) => pair.includes("known_browser")).join("; ");

  it("always lets the owner in on a browser where they have signed in", async () => {
    const send = await startServer();
    const cookie = kept(await signUp(send, email));
    const line = (await signIn(send, "203.0.113.1", password)).headers.getSetCookie().find((value) => value.includes("known_browser"))!;
    expect(line).toMatch(/^__Secure-.*HttpOnly.*Secure/i);
    expect(line).not.toMatch(/ana/i);
    shared.counts.set(accountKey, 500);
    shared.counts.set(`${accountKey}:203.0.113.1`, 500);
    expect((await signIn(send, "203.0.113.1", password)).status).toBe(429);
    const from = (given: string, held = cookie) => send("/sign-in/email", { email, password: given }, "203.0.113.1", held);
    const entered = await from(password);
    expect(entered.status).toBe(200);
    expect(entered.headers.get("set-cookie")).toContain("session_token=");
    // Known as the same browser, and the counts of the others stay.
    expect(kept(entered)).toBe(cookie);
    expect(shared.counts.get(accountKey)).toBe(500);

    // Its own wrong passwords are counted too, and only there.
    for (let i = 0; i < 10; i += 1) expect((await from("wrong-one")).status).toBe(401);
    expect((await from(password)).status).toBe(429);
    expect(shared.counts.get(accountKey)).toBe(500);
  }, 30_000);

  it("starts a known browser again after a new password", async () => {
    const send = await startServer();
    const cookie = kept(await signUp(send, email));
    const from = (given: string) => send("/sign-in/email", { email, password: given }, "203.0.113.1", cookie);
    for (let i = 0; i < 10; i += 1) await from("wrong-one");
    expect((await from(password)).status).toBe(429);
    await send("/request-password-reset", { email });
    const { token } = sendPasswordReset.mock.calls.at(-1)![0];
    // The link may be opened on another device.
    expect((await send("/reset-password", { token, newPassword: "another-password" }, "198.51.100.7")).status).toBe(200);
    const entered = await from("another-password");
    expect(entered.status).toBe(200);
    // The cookie from before the new password no longer counts, the one just given does.
    shared.counts.set(accountKey, 500);
    expect((await from("another-password")).status).toBe(429);
    expect(kept(entered)).not.toBe(cookie);
    expect((await send("/sign-in/email", { email, password: "another-password" }, "203.0.113.1", kept(entered))).status).toBe(200);
  }, 30_000);

  it("remembers the browser where a new password was chosen", async () => {
    const send = await startServer();
    await signUp(send, email);
    await send("/request-password-reset", { email });
    const { token } = sendPasswordReset.mock.calls.at(-1)![0];
    const reset = () => send("/reset-password", { token, newPassword: "another-password" }, "198.51.100.7");
    const cookie = kept(await reset());
    shared.counts.set(accountKey, 500);
    expect((await send("/sign-in/email", { email, password: "another-password" }, "198.51.100.7", cookie)).status).toBe(200);
    // The link works once: used again, it gives nothing.
    const again = await reset();
    expect(again.status).toBe(400);
    expect(kept(again)).toBe("");
  }, 30_000);

  it("confirms a saved password when the browser cannot be remembered", async () => {
    const send = await startServer();
    await signUp(send, email);
    await send("/request-password-reset", { email });
    const { token } = sendPasswordReset.mock.calls.at(-1)![0];
    const users = store.tables.user;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // The counts are cleared once the password is saved: the accounts cannot be read from then on.
    shared.onRelease = () => {
      store.tables.user = undefined as never;
    };
    const reset = await send("/reset-password", { token, newPassword: "another-password" });
    shared.onRelease = () => {};
    store.tables.user = users;
    const logged = warn.mock.calls.flat().join(" ");
    warn.mockRestore();
    expect(reset.status).toBe(200);
    expect(kept(reset)).toBe("");
    expect(logged).toContain("known_browser.failed");
    expect(logged).not.toContain(email);
    expect((await send("/sign-in/email", { email, password: "another-password" })).status).toBe(200);
  }, 30_000);

  it("remembers the browser when its session is renewed", async () => {
    const send = await startServer();
    const session = (await signUp(send, email)).headers.getSetCookie().find((line) => line.includes("session_token="))!.split(";")[0];
    const read = () => send("/get-session", undefined, "203.0.113.1", session);
    expect(kept(await read())).toBe("");
    store.tables.session[0].expiresAt = new Date(Date.now() + 2 * 24 * 3_600_000);
    expect(kept(await read())).toContain("known_browser_");
  }, 30_000);

  it("does not take the cookie of another account, nor a changed one", async () => {
    const send = await startServer();
    const cookie = kept(await signUp(send, email));
    const other = kept(await signUp(send, "bob@example.com"));
    shared.counts.set(accountKey, 500);
    const name = cookie.split("=")[0];
    const forged = [other, `${name}=${other.slice(other.indexOf("=") + 1)}`, `${cookie.slice(0, name.length + 5)}0${cookie.slice(name.length + 6)}x`, `${name}=1`];
    for (const held of forged) {
      expect((await send("/sign-in/email", { email, password }, "203.0.113.1", held)).status).toBe(429);
    }
  }, 30_000);

  it("counts a block of IPv6 addresses as one network", async () => {
    const send = await startServer();
    await signUp(send, email, "2001:db8:1:100::1");
    await signUp(send, "bob@example.com", "2001:db8:1:1ff::1");
    await signUp(send, "eve@example.com", "2001:db8:1:200::1");
    expect([...shared.counts].filter(([key]) => key.startsWith("auth:new-accounts:")).map(([, count]) => count)).toEqual([2, 1]);

    for (let i = 0; i < 10; i += 1) expect((await signIn(send, `2001:db8:1:${i}00::1`)).status).toBe(401);
    expect((await signIn(send, "2001:db8:1:ffff::1", password)).status).toBe(429);
    expect((await signIn(send, "2001:db8:2::1", password)).status).toBe(200);
  }, 30_000);

  it("counts only the wrong passwords in a row", async () => {
    const send = await startServer();
    await signUp(send, email);
    for (let i = 0; i < 9; i += 1) await signIn(send, "203.0.113.1");
    expect((await signIn(send, "203.0.113.1", password)).status).toBe(200);
    expect([...shared.counts.keys()].filter((key) => key.startsWith("auth:account:"))).toEqual([]);
  }, 30_000);

  it("lets simultaneous tries pass no more than the count", async () => {
    const send = await startServer();
    const answers = await Promise.all(Array.from({ length: 15 }, () => signIn(send, "203.0.113.1")));
    expect(answers.filter(({ status }) => status === 401)).toHaveLength(10);
  }, 30_000);

  it("starts again after a new password", async () => {
    const send = await startServer();
    await signUp(send, email);
    for (let i = 0; i < 11; i += 1) await signIn(send, "203.0.113.1");
    await send("/request-password-reset", { email });
    const { token } = sendPasswordReset.mock.calls.at(-1)![0];
    expect((await send("/reset-password", { token, newPassword: "another-password" })).status).toBe(200);
    expect((await signIn(send, "203.0.113.1", "another-password")).status).toBe(200);
  }, 30_000);

  it("keeps the limits of an instance when the shared counter is down", async () => {
    const send = await startServer();
    await signUp(send, email);
    shared.down = true;
    expect((await signIn(send, "203.0.113.9", password)).status).toBe(200);
    const network: number[] = [];
    const { checkRateLimitInMemory } = await import("@/lib/observability/rate-limit");
    for (let i = 0; i < 57; i += 1) checkRateLimitInMemory({ key: "auth:203.0.113.1|/sign-in/email", max: 60, windowMs: 900_000 });
    for (let i = 0; i < 4; i += 1) network.push((await send("/sign-in/email", { email: `${i}@example.com`, password: "wrong-one" })).status);
    expect(network).toEqual([401, 401, 401, 429]);
    for (let i = 0; i < 10; i += 1) expect((await signIn(send, "198.51.100.1")).status).toBe(401);
    expect((await signIn(send, "198.51.100.1")).status).toBe(429);
    for (let i = 0; i < 89; i += 1) checkRateLimitInMemory({ key: accountKey, max: 100, windowMs: 3_600_000 });
    expect((await signIn(send, "198.51.100.49")).status).toBe(401);
    expect((await signIn(send, "198.51.100.50")).status).toBe(429);
  }, 30_000);

  it("counts the sign-ups of one network in an hour", async () => {
    const statuses: number[] = [];
    for (let instance = 0; instance < 2; instance += 1) {
      const send = await startServer();
      if (instance) shared.counts.set("auth:203.0.113.1|/sign-up/email", 38);
      for (let i = 0; i < 3; i += 1) statuses.push((await signUp(send, `${instance}-${i}@example.com`)).status);
      if (instance) expect((await signUp(send, email, "198.51.100.7")).status).toBe(200);
    }
    expect(statuses).toEqual([...Array(5).fill(200), 429]);
  }, 30_000);

  it("counts the accounts really made by one network in a day, also when they are simultaneous", async () => {
    const send = await startServer();
    const nextHour = () => void shared.counts.delete("auth:203.0.113.1|/sign-up/email");
    const created = () => shared.counts.get("auth:new-accounts:203.0.113.1");
    await signUp(send, email);
    await signUp(send, email);
    expect(created()).toBe(1);
    for (let i = 0; i < 27; i += 1) {
      nextHour();
      await signUp(send, `${i}@example.com`);
    }
    nextHour();
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => signUp(send, `last-${i}@example.com`)));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 429, 429, 429, 429]);
    expect(store.tables.user).toHaveLength(30);
    expect((await signUp(send, "other@example.com", "198.51.100.7")).status).toBe(200);
  }, 30_000);

  it("writes nothing in the shared counters to read the session", async () => {
    const send = await startServer();
    expect((await send("/get-session")).status).toBe(200);
    expect(shared.counts.size).toBe(0);
  }, 30_000);
});
