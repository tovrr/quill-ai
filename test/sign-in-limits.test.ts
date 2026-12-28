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
vi.mock("@/lib/auth/password-reset", () => ({ RESET_LINK_SECONDS: 3600, sendPasswordReset: vi.fn() }));
// The counter that every instance shares.
vi.mock("@/lib/observability/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/observability/rate-limit")>()),
  checkRateLimit: async ({ key, max }: { key: string; max: number }) => {
    if (shared.down) return { allowed: false, limit: max, remaining: 0, retryAfterSeconds: 900, unavailable: true };
    const count = (shared.counts.get(key) ?? 0) + 1;
    shared.counts.set(key, count);
    return { allowed: count <= max, limit: max, remaining: Math.max(0, max - count), retryAfterSeconds: 900 };
  },
}));

const SITE = "https://nirlo.app";
const email = "ana@example.com";
const password = "a-long-password";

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

  it("counts the tries on one account from all networks, whatever the case of its address", async () => {
    const send = await startServer();
    let last = 0;
    for (let i = 0; i < 31; i += 1) {
      last = (await send("/sign-in/email", { email: i % 2 ? email : "ANA@Example.com", password: "wrong-one" }, `198.51.100.${i}`)).status;
      if (i === 29) expect(last).toBe(401);
    }
    expect(last).toBe(429);
    expect([...shared.counts.keys()].join()).not.toMatch(/ana@example/i);
    expect((await send("/sign-in/email", { email: "bob@example.com", password: "wrong-one" }, "198.51.100.99")).status).toBe(401);
  }, 30_000);

  it("lets the right password in, also when the shared counter is down", async () => {
    const send = await startServer();
    expect((await send("/sign-up/email", { email, password, name: "Ana" })).status).toBe(200);
    expect((await send("/sign-in/email", { email, password })).status).toBe(200);
    shared.down = true;
    expect((await send("/sign-in/email", { email, password })).status).toBe(200);
  }, 30_000);

  it("counts the new accounts of one network, and leaves the others alone", async () => {
    const statuses: number[] = [];
    for (let instance = 0; instance < 2; instance += 1) {
      const send = await startServer();
      for (let i = 0; i < 6; i += 1) {
        statuses.push((await send("/sign-up/email", { email: `${instance}-${i}@example.com`, password, name: "Ana" })).status);
      }
      if (instance) {
        expect((await send("/sign-up/email", { email, password, name: "Ana" }, "198.51.100.7")).status).toBe(200);
        expect((await send("/sign-in/email", { email: "0-0@example.com", password })).status).toBe(200);
      }
    }
    expect(statuses).toEqual([...Array(10).fill(200), 429, 429]);
  }, 30_000);

  it("writes nothing in the shared counters to read the session", async () => {
    const send = await startServer();
    expect((await send("/get-session")).status).toBe(200);
    expect(shared.counts.size).toBe(0);
  }, 30_000);
});
