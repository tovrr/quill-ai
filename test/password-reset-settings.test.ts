import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Loaded here, once, so that their slow first import is not on the time of the first test.
import "better-auth";
import "better-auth/adapters/memory";
import "better-auth/plugins/one-time-token";
import { MAX_EMAILS_PER_DAY } from "@/lib/auth/email-confirmation";
import { linkOutcome } from "@/lib/auth/password-forms";
import { checkRateLimitInMemory, releaseRateLimit } from "@/lib/observability/rate-limit";

// The real settings of src/lib/auth/server.ts, on a database in memory.
type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));
const sendPasswordReset = vi.hoisted(() => vi.fn());
const sendEmailConfirmation = vi.hoisted(() => vi.fn());
// The deletions that fail, in order: false lets one pass.
const failures = vi.hoisted(() => ({ apiKey: [] as boolean[], verification: [] as boolean[] }));
const mayFail = vi.hoisted(() => (table: "apiKey" | "verification", userId: string) => {
  if (failures[table].shift()) throw new Error(`Failed query: delete from "${table}" params: ${userId}`);
});

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter(store.tables) };
});
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/account/deletion", () => ({ beforeAccountDeletion: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({
  markEmailVerified: async (userId: string) => {
    for (const row of store.tables.user) if (row.id === userId) row.emailVerified = true;
  },
  deleteApiKeysOfUser: async (userId: string) => {
    mayFail("apiKey", userId);
    store.tables.apiKey = store.tables.apiKey.filter((row) => row.userId !== userId);
  },
  deleteVerificationsOfUser: async (userId: string, keptId?: string) => {
    mayFail("verification", userId);
    store.tables.verification = store.tables.verification.filter((row) => row.value !== userId || row.id === keptId);
  },
}));
vi.mock("@/lib/auth/email-confirmation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/email-confirmation")>()),
  sendEmailConfirmation,
}));
vi.mock("@/lib/auth/password-reset", () => ({ RESET_LINK_SECONDS: 3600, sendPasswordReset }));

const SECRET = "k9Vw2Qm7Zx4Lr8Tn1Yb6Hc3Jd5Fg0PsAeUiOq";
const email = "ana@example.com";
const rows = (table: string): Row[] => store.tables[table];

async function loadAuth() {
  vi.resetModules();
  return (await import("@/lib/auth/server")).auth;
}

/** An account, and the token of a link asked for it. */
async function askForLink(auth: Awaited<ReturnType<typeof loadAuth>>): Promise<string> {
  await auth.api.requestPasswordReset({ body: { email } });
  return sendPasswordReset.mock.calls.at(-1)![0].token;
}

beforeEach(() => {
  for (const table of ["user", "session", "account", "verification", "apiKey"]) store.tables[table] = [];
  Object.assign(failures, { apiKey: [], verification: [] });
  sendPasswordReset.mockReset().mockResolvedValue(undefined);
  sendEmailConfirmation.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  vi.stubEnv("BETTER_AUTH_URL", "https://nirlo.app");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("RESEND_API_KEY", "key");
  vi.stubEnv("EMAIL_FROM", "Nirlo <no-reply@example.com>");
});
afterEach(() => vi.unstubAllEnvs());

describe("the password reset settings", () => {
  it.each(["RESEND_API_KEY", "EMAIL_FROM", "BETTER_AUTH_URL"])("stay off without %s", async (name) => {
    vi.stubEnv(name, "");
    const auth = await loadAuth();
    expect(auth.options.emailAndPassword.sendResetPassword).toBeUndefined();
    await expect(auth.api.requestPasswordReset({ body: { email } })).rejects.toMatchObject({
      body: { code: "RESET_PASSWORD_DISABLED" },
    });
  });

  it("make the link with the address of the settings, whatever the request says", async () => {
    const auth = await loadAuth();
    await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    const response = await auth.handler(
      new Request("https://other.example/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nirlo.app", "x-forwarded-host": "other.example" },
        body: JSON.stringify({ email }),
      }),
    );
    expect(response.status).toBe(200);
    expect(sendPasswordReset.mock.calls[0][0].origin).toBe("https://nirlo.app");
  });

  it("give the same answer for an address without an account", async () => {
    const auth = await loadAuth();
    await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    const known = await auth.api.requestPasswordReset({ body: { email } });
    expect(await auth.api.requestPasswordReset({ body: { email: "nobody@example.com" } })).toEqual(known);
    expect(sendPasswordReset).toHaveBeenCalledTimes(1);
  });

  it("keep no token in the table, and end the link after an hour", async () => {
    const auth = await loadAuth();
    await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    const token = await askForLink(auth);
    expect(rows("verification")).toHaveLength(1);
    expect(JSON.stringify(rows("verification"))).not.toContain(token);
    const minutes = ((rows("verification")[0].expiresAt as Date).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);

    rows("verification")[0].expiresAt = new Date(Date.now() - 1000);
    await expect(auth.api.resetPassword({ body: { newPassword: "new-password", token } })).rejects.toMatchObject({
      body: { code: "INVALID_TOKEN" },
    });
  });

  it("change the password, sign out everywhere, and clear the requests of the account", async () => {
    const auth = await loadAuth();
    await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    expect(rows("session")).toHaveLength(1);
    const first = await askForLink(auth);
    const second = await askForLink(auth);

    await auth.api.resetPassword({ body: { newPassword: "new-password", token: second } });
    expect(rows("session")).toHaveLength(0);
    expect(rows("verification")).toHaveLength(0);
    for (const token of [first, second]) {
      await expect(auth.api.resetPassword({ body: { newPassword: "third-password", token } })).rejects.toMatchObject({
        body: { code: "INVALID_TOKEN" },
      });
    }
    await expect(auth.api.signInEmail({ body: { email, password: "old-password" } })).rejects.toThrow();
    expect((await auth.api.signInEmail({ body: { email, password: "new-password" } })).user.email).toBe(email);
  });

  it("end the API keys of the account, and no other", async () => {
    const auth = await loadAuth();
    const { user } = await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    rows("apiKey").push({ id: "k1", userId: user.id }, { id: "k2", userId: user.id }, { id: "k3", userId: "other" });
    const token = await askForLink(auth);
    expect(rows("apiKey")).toHaveLength(3);
    await auth.api.resetPassword({ body: { newPassword: "new-password", token } });
    expect(rows("apiKey").map((row) => row.id)).toEqual(["k3"]);
  });

  it.each(["apiKey", "verification"] as const)("change nothing when the %s rows cannot be deleted, and work on a second try", async (table) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const auth = await loadAuth();
    const { user } = await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    rows("apiKey").push({ id: "k1", userId: user.id });
    const token = await askForLink(auth);
    const reset = () =>
      auth.handler(
        new Request("https://nirlo.app/api/auth/reset-password", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://nirlo.app" },
          body: JSON.stringify({ newPassword: "new-password", token }),
        }),
      );
    failures[table] = [true];
    const refused = await reset();
    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(refused.status).toBe(500);
    expect(linkOutcome(JSON.parse((await refused.text()) || "{}") ?? {})).toEqual({
      state: "idle",
      error: "Something went wrong. Check your connection and try again.",
    });
    expect(logged).toContain("/api/auth/reset-password");
    for (const secret of [user.id, email, token]) expect(logged).not.toContain(secret);
    expect(rows("session")).toHaveLength(1);
    await auth.api.signInEmail({ body: { email, password: "old-password" } });

    expect((await reset()).status).toBe(200);
    expect([rows("apiKey"), rows("verification"), rows("session")]).toEqual([[], [], []]);
    await auth.api.signInEmail({ body: { email, password: "new-password" } });
  });

  it("stay done when only the second deletion fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const auth = await loadAuth();
    const { user } = await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    rows("apiKey").push({ id: "k1", userId: user.id });
    failures.apiKey = [false, true];
    await auth.api.resetPassword({ body: { newPassword: "new-password", token: await askForLink(auth) } });
    expect(rows("apiKey")).toHaveLength(0);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it.each([
    ["an unknown link", "new-password", "unknown", 0],
    ["a password that is too short", "short", null, 0],
    ["an expired link", "new-password", null, -1000],
  ])("delete no key for %s", async (_name, newPassword, wrongToken, expiresIn) => {
    const auth = await loadAuth();
    const { user } = await auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });
    rows("apiKey").push({ id: "k1", userId: user.id });
    const token = wrongToken ?? (await askForLink(auth));
    if (expiresIn) rows("verification")[0].expiresAt = new Date(Date.now() + expiresIn);
    await expect(auth.api.resetPassword({ body: { newPassword, token } })).rejects.toThrow();
    expect(rows("apiKey")).toHaveLength(1);
  });

  it("add a password to an account made with Google, which keeps its Google sign-in", async () => {
    const auth = await loadAuth();
    const now = new Date();
    rows("user").push({ id: "u1", name: "Ana", email, emailVerified: true, createdAt: now, updatedAt: now });
    rows("account").push({ id: "a1", userId: "u1", providerId: "google", accountId: "g1", createdAt: now, updatedAt: now });
    const token = await askForLink(auth);
    await auth.api.resetPassword({ body: { newPassword: "new-password", token } });
    expect(rows("account").map((row) => [row.userId, row.providerId])).toEqual([["u1", "google"], ["u1", "credential"]]);
    expect((await auth.api.signInEmail({ body: { email, password: "new-password" } })).user.id).toBe("u1");
  });
});

describe("the settings of the address confirmation", () => {
  const signUp = (auth: Awaited<ReturnType<typeof loadAuth>>) =>
    auth.api.signUpEmail({ body: { email, name: "Ana", password: "old-password" } });

  it("send one email at sign-up, which does not wait for it, and confirm the address with its link", async () => {
    const auth = await loadAuth();
    expect((await signUp(auth)).token).toBeTruthy();
    expect(rows("user")[0].emailVerified).toBe(false);
    expect(sendEmailConfirmation).toHaveBeenCalledTimes(1);
    const { origin, token } = sendEmailConfirmation.mock.calls[0][0];
    expect(origin).toBe("https://nirlo.app");
    await expect(auth.api.verifyEmail({ query: { token: `${token}x` } })).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
    await auth.api.verifyEmail({ query: { token } });
    expect(rows("user")[0].emailVerified).toBe(true);
  });

  it("confirm the address with the token of the link in the body of a request", async () => {
    const auth = await loadAuth();
    const { POST } = await import("@/app/api/confirm-email/route");
    const { confirmAddress } = await import("@/lib/auth/password-forms");
    const post = async (body: unknown) =>
      POST(new Request("https://nirlo.app/api/confirm-email", { method: "POST", body: JSON.stringify(body) }));
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      urls.push(url);
      return post(JSON.parse(String(init.body)));
    });
    await signUp(auth);
    const { token } = sendEmailConfirmation.mock.calls[0][0];

    for (const bad of [`${token}x`, "", "x".repeat(2_001)]) {
      expect(linkOutcome(await confirmAddress(bad)).state).toBe("expired");
    }
    expect((await post({ token: 1 })).status).toBe(401);
    expect((await post(null)).status).toBe(400);
    expect(rows("user")[0].emailVerified).toBe(false);

    expect(linkOutcome(await confirmAddress(token)).state).toBe("done");
    expect(rows("user")[0].emailVerified).toBe(true);
    // Pressed again, in another tab for instance.
    expect(linkOutcome(await confirmAddress(token)).state).toBe("done");
    expect(new Set(urls)).toEqual(new Set(["/api/confirm-email"]));

    let last = await post({ token });
    for (let i = 0; i < 60; i += 1) last = await post({ token });
    expect(last.status).toBe(429);
    expect(Number(last.headers.get("Retry-After"))).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });

  it("send nothing while the email service is not set", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await signUp(await loadAuth());
    expect(sendEmailConfirmation).not.toHaveBeenCalled();
  });

  it("refuse to send the link again once the emails of the day are sent, account or not", async () => {
    const auth = await loadAuth();
    await signUp(auth);
    sendEmailConfirmation.mockClear();
    const resend = (to: string) =>
      auth.handler(
        new Request("https://nirlo.app/api/auth/send-verification-email", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://nirlo.app" },
          body: JSON.stringify({ email: to }),
        }),
      );
    expect((await resend(email)).status).toBe(200);
    expect(sendEmailConfirmation).toHaveBeenCalledTimes(1);

    const key = `email-confirmation-day:${new Date().toISOString().slice(0, 10)}`;
    for (let n = 0; n < MAX_EMAILS_PER_DAY; n++) checkRateLimitInMemory({ key, max: MAX_EMAILS_PER_DAY, windowMs: 60_000 });
    try {
      for (const to of [email, "nobody@example.com"]) {
        const refused = await resend(to);
        expect(refused.status).toBe(429);
        expect(await refused.json()).toMatchObject({ message: "We cannot send more confirmation emails today. Try again tomorrow." });
      }
      expect(sendEmailConfirmation).toHaveBeenCalledTimes(1);
    } finally {
      await releaseRateLimit(key);
    }
  });

  it("confirm the address with a password link too", async () => {
    const auth = await loadAuth();
    await signUp(auth);
    await auth.api.resetPassword({ body: { newPassword: "new-password", token: await askForLink(auth) } });
    expect(rows("user")[0].emailVerified).toBe(true);
  });
});
