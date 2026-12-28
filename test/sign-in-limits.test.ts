import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Loaded here, once, so that their slow first import is not on the time of the first test.
import "better-auth";
import "better-auth/adapters/memory";
import "better-auth/plugins/one-time-token";

const store = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));
// Read once by Better Auth, which counts nothing outside production.
vi.hoisted(() => vi.stubEnv("NODE_ENV", "production"));
const shared = vi.hoisted(() => ({ counts: new Map<string, number>(), down: false }));

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter(store.tables) };
});
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/account/deletion", () => ({ beforeAccountDeletion: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({ deleteApiKeysOfUser: vi.fn(), deleteVerificationsOfUser: vi.fn() }));
const sendPasswordReset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/password-reset", () => ({ RESET_LINK_SECONDS: 3600, sendPasswordReset }));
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
  return (path: string, body?: object, ip = "203.0.113.1") =>
    auth.handler(
      new Request(`${SITE}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", origin: SITE, "x-forwarded-for": ip },
        body: body && JSON.stringify(body),
      }),
    );
}

beforeEach(() => {
  for (const table of ["user", "session", "account", "verification"]) store.tables[table] = [];
  shared.counts.clear();
  shared.down = false;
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
      for (let i = 0; i < 7; i += 1) {
        statuses.push((await send("/sign-in/email", { email: `${instance}-${i}@example.com`, password: "wrong-one" })).status);
      }
    }
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(401));
    expect(statuses[20]).toBe(429);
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
    for (let i = 0; i < 21; i += 1) network.push((await send("/sign-in/email", { email: `${i}@example.com`, password: "wrong-one" })).status);
    expect(network).toEqual([...Array(20).fill(401), 429]);
    for (let i = 0; i < 10; i += 1) expect((await signIn(send, "198.51.100.1")).status).toBe(401);
    expect((await signIn(send, "198.51.100.1")).status).toBe(429);
    const { checkRateLimitInMemory } = await import("@/lib/observability/rate-limit");
    for (let i = 0; i < 89; i += 1) checkRateLimitInMemory({ key: accountKey, max: 100, windowMs: 3_600_000 });
    expect((await signIn(send, "198.51.100.49")).status).toBe(401);
    expect((await signIn(send, "198.51.100.50")).status).toBe(429);
  }, 30_000);

  it("counts the sign-ups of one network in an hour", async () => {
    const statuses: number[] = [];
    for (let instance = 0; instance < 2; instance += 1) {
      const send = await startServer();
      for (let i = 0; i < 6; i += 1) statuses.push((await signUp(send, `${instance}-${i}@example.com`)).status);
      if (instance) expect((await signUp(send, email, "198.51.100.7")).status).toBe(200);
    }
    expect(statuses).toEqual([...Array(10).fill(200), 429, 429]);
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
