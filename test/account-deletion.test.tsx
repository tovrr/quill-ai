import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const mocks = vi.hoisted(() => ({
  entitlement: vi.fn(),
  customers: vi.fn(),
  subscriptions: vi.fn(),
  openPages: vi.fn(),
  closePage: vi.fn(),
  deleteUserById: vi.fn(),
  deleteVerifications: vi.fn(),
  deleteCounters: vi.fn(),
  reportError: vi.fn(),
  signOut: vi.fn(),
  deleteUser: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data/db-helpers", () => ({
  getUserEntitlementByUserId: mocks.entitlement,
  deleteUserById: mocks.deleteUserById,
  deleteVerificationsOfUser: mocks.deleteVerifications,
}));
vi.mock("@/lib/observability/rate-limit-postgres", async (original) => ({
  ...(await original<object>()),
  deleteCountersOfUserQuery: mocks.deleteCounters,
}));
vi.mock("@/lib/observability/error-reporting", async (original) => ({
  ...(await original<object>()),
  reportServerError: mocks.reportError,
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: mocks.signOut, deleteUser: mocks.deleteUser } }));
vi.mock("@/lib/stripe/client", () => ({
  stripeClient: {
    stripe: {
      customers: { list: mocks.customers },
      subscriptions: { list: mocks.subscriptions },
      checkout: { sessions: { list: mocks.openPages, expire: mocks.closePage } },
    },
  },
}));

import { DeleteAccount, DeletionProblemNotice } from "@/components/settings/DeleteAccount";
import { deleteAccount } from "@/lib/account/delete-account";
import { beforeAccountDeletion, willRenew } from "@/lib/account/deletion";
import { deletionProblem } from "@/lib/account/deletion-messages";
import { trialUsedKey } from "@/lib/auth/trial-used";
import { auth as appAuth } from "@/lib/auth/server";
import { signOutToLogin } from "@/lib/auth/sign-out";

const ORIGIN = "http://localhost:3000";

/** The real Better Auth route, with the user options of the app, on an in-memory database. */
async function signedUpUser() {
  const store: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [] };
  const auth = betterAuth({
    database: memoryAdapter(store),
    secret: "test-secret-test-secret-test-secret-0",
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true },
    user: appAuth.options.user,
  });
  // One statement in Postgres: the foreign keys take the sessions and the sign-in methods along.
  mocks.deleteUserById.mockImplementation(async (id: string) => {
    store.user = store.user.filter((row) => row.id !== id);
    store.session = store.session.filter((row) => row.userId !== id);
    store.account = store.account.filter((row) => row.userId !== id);
  });
  const post = (path: string, body: unknown, cookie?: string) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      }),
    );
  const signUp = await post("sign-up/email", { name: "Test", email: "test@example.com", password: "a-long-password" });
  const cookie = signUp.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { store, cookie, deleteUser: (withCookie?: string) => post("delete-user", {}, withCookie) };
}

const subscription = (overrides: object = {}) => ({
  status: "active",
  cancel_at_period_end: false,
  cancel_at: null,
  ...overrides,
});

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "test-key");
  mocks.entitlement.mockReset().mockResolvedValue(undefined);
  mocks.customers.mockReset().mockResolvedValue({ data: [] });
  mocks.subscriptions.mockReset().mockResolvedValue({ data: [] });
  mocks.openPages.mockReset().mockResolvedValue({ data: [] });
  mocks.closePage.mockReset().mockResolvedValue({});
  mocks.deleteVerifications.mockReset().mockResolvedValue(undefined);
  mocks.deleteCounters.mockReset().mockResolvedValue(undefined);
  mocks.reportError.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/delete-user", () => {
  it("refuses a call without a session", async () => {
    const { store, deleteUser } = await signedUpUser();
    expect((await deleteUser()).status).toBe(401);
    expect(store.user).toHaveLength(1);
  });

  it("deletes the user, the sessions and the sign-in methods", async () => {
    const { store, cookie, deleteUser } = await signedUpUser();
    expect((await deleteUser(cookie)).status).toBe(200);
    expect(store.user).toHaveLength(0);
    expect(store.session).toHaveLength(0);
    expect(store.account).toHaveLength(0);
    expect(mocks.deleteUserById).toHaveBeenCalledWith(expect.any(String), trialUsedKey("test@example.com"));
  });

  it("then deletes the email requests and the limit counters, which have no foreign key", async () => {
    const { store, cookie, deleteUser } = await signedUpUser();
    const id = store.user[0].id;
    mocks.deleteVerifications.mockRejectedValue(new Error("database down"));
    expect((await deleteUser(cookie)).status).toBe(200);
    expect(store.user).toHaveLength(0);
    expect(mocks.deleteVerifications).toHaveBeenCalledWith(id);
    expect(mocks.deleteCounters).toHaveBeenCalledWith(id);
    expect(mocks.reportError).toHaveBeenCalledTimes(1);
  });

  it("asks to sign in again when the session is more than a day old", async () => {
    const { store, cookie, deleteUser } = await signedUpUser();
    store.session[0].createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    const response = await deleteUser(cookie);
    expect(response.status).toBe(400);
    expect(deletionProblem((await response.json()).code).action).toBe("sign-in");
    expect(store.user).toHaveLength(1);
  });

  it("keeps the account while a subscription renews", async () => {
    mocks.entitlement.mockResolvedValue({ stripeCustomerId: "cus_1" });
    mocks.subscriptions.mockResolvedValue({ data: [subscription()] });
    const { store, cookie, deleteUser } = await signedUpUser();
    const response = await deleteUser(cookie);
    expect(response.status).toBe(409);
    expect(deletionProblem((await response.json()).code).action).toBe("billing");
    expect(store.user).toHaveLength(1);
    expect(store.session).toHaveLength(1);
  });

  it("keeps every way to sign in when the user cannot be deleted", async () => {
    const { store, cookie, deleteUser } = await signedUpUser();
    mocks.deleteUserById.mockRejectedValue(new Error("database"));
    expect((await deleteUser(cookie)).status).toBeGreaterThanOrEqual(500);
    expect(store.user).toHaveLength(1);
    expect(store.session).toHaveLength(1);
    expect(store.account).toHaveLength(1);
  });

  it("does not send to the billing portal for a subscription found by e-mail only", async () => {
    mocks.customers.mockResolvedValue({ data: [{ id: "cus_new" }] });
    mocks.subscriptions.mockResolvedValue({ data: [subscription()] });
    mocks.entitlement.mockResolvedValue({ stripeCustomerId: "cus_stored" });
    mocks.subscriptions.mockImplementation(async ({ customer }: { customer: string }) => ({
      data: customer === "cus_new" ? [subscription()] : [],
    }));
    const { store, cookie, deleteUser } = await signedUpUser();
    const response = await deleteUser(cookie);
    expect(response.status).toBe(409);
    const problem = deletionProblem((await response.json()).code);
    expect(problem.action).toBeUndefined();
    expect(problem.text).toContain("support@nirlo.app");
    expect(store.user).toHaveLength(1);
  });

  it("keeps the account when Stripe cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.customers.mockRejectedValue(new Error("network"));
    const { store, cookie, deleteUser } = await signedUpUser();
    const response = await deleteUser(cookie);
    expect(response.status).toBe(503);
    expect(deletionProblem((await response.json()).code).text).toContain("Nothing was deleted");
    expect(store.user).toHaveLength(1);
  });

  it("closes the payment pages this account left open, before it reads the subscriptions", async () => {
    mocks.customers.mockResolvedValue({ data: [{ id: "cus_1" }] });
    const { store, cookie, deleteUser } = await signedUpUser();
    mocks.openPages.mockResolvedValue({
      data: [
        { id: "cs_mine", metadata: { userId: store.user[0].id } },
        { id: "cs_other", metadata: { userId: "someone-else" } },
      ],
    });
    expect((await deleteUser(cookie)).status).toBe(200);
    expect(mocks.openPages).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_1", status: "open" }));
    expect(mocks.closePage.mock.calls).toEqual([["cs_mine"]]);
    expect(mocks.closePage.mock.invocationCallOrder[0]).toBeLessThan(mocks.subscriptions.mock.invocationCallOrder[0]);
    expect(store.user).toHaveLength(0);
    expect(mocks.customers).toHaveBeenCalledWith({ email: "test@example.com", limit: 100 });
  });

  it("keeps the account when a payment page cannot be closed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.customers.mockResolvedValue({ data: [{ id: "cus_1" }] });
    const { store, cookie, deleteUser } = await signedUpUser();
    mocks.openPages.mockResolvedValue({ data: [{ id: "cs_mine", metadata: { userId: store.user[0].id } }] });
    mocks.closePage.mockRejectedValue(new Error("This Session is already complete"));
    expect((await deleteUser(cookie)).status).toBe(503);
    expect(store.user).toHaveLength(1);
  });

  it("ignores a stored customer that no longer exists in Stripe", async () => {
    mocks.entitlement.mockResolvedValue({ stripeCustomerId: "cus_old" });
    const gone = Object.assign(new Error("gone"), { code: "resource_missing" });
    mocks.openPages.mockRejectedValue(gone);
    mocks.subscriptions.mockRejectedValue(gone);
    const { store, cookie, deleteUser } = await signedUpUser();
    expect((await deleteUser(cookie)).status).toBe(200);
    expect(store.user).toHaveLength(0);
  });
});

describe("willRenew", () => {
  it.each([
    [subscription(), true],
    [subscription({ status: "past_due" }), true],
    [subscription({ status: "incomplete" }), true],
    [subscription({ status: "paused" }), true],
    [subscription({ cancel_at_period_end: true }), false],
    [subscription({ cancel_at: 1798761600 }), false],
    [subscription({ status: "canceled" }), false],
  ])("%j: %s", (value, expected) => {
    expect(willRenew(value as Parameters<typeof willRenew>[0])).toBe(expected);
  });
});

describe("rows of a deleted user", () => {
  const tables = (Object.values(schema) as unknown[]).filter((value): value is PgTable => is(value, PgTable));
  // Cost statistics: the row stays, without the user.
  const DETACHED = ["metric", "model_usage_event"];
  // No key to the user: these rows go with their chat.
  const THROUGH_CHAT = ["tool_approval_use"];

  it("go with the user in every table that names one", () => {
    const withUser = tables.filter((table) => "userId" in getTableColumns(table));
    expect(withUser.length).toBeGreaterThan(15);
    for (const table of withUser) {
      const name = getTableName(table);
      const parent = THROUGH_CHAT.includes(name) ? "chat" : "user";
      const key = getTableConfig(table).foreignKeys.find((fk) => getTableName(fk.reference().foreignTable) === parent);
      expect(key?.onDelete, name).toBe(DETACHED.includes(name) ? "set null" : "cascade");
    }
  });
});

describe("in the browser", () => {
  const assign = vi.fn();
  const clear = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("window", { location: { assign } });
    vi.stubGlobal("localStorage", { clear });
    vi.stubGlobal("sessionStorage", { clear });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("signs out, then opens the sign-in page", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    expect(await signOutToLogin()).toBe(true);
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("stays on the page when the session was not ended", async () => {
    mocks.signOut.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    expect(await signOutToLogin()).toBe(false);
    mocks.signOut.mockRejectedValueOnce(new Error("network"));
    expect(await signOutToLogin()).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("clears this browser and leaves after the deletion", async () => {
    mocks.deleteUser.mockResolvedValue({ data: { success: true }, error: null });
    expect(await deleteAccount()).toBeNull();
    expect(clear).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledWith("/");
    await deleteAccount("fr");
    expect(assign).toHaveBeenLastCalledWith("/fr");
  });

  it("keeps this browser as it is and says why when the deletion is refused", async () => {
    mocks.deleteUser.mockResolvedValueOnce({ data: null, error: { code: "SUBSCRIPTION_ACTIVE" } });
    expect((await deleteAccount())?.action).toBe("billing");
    mocks.deleteUser.mockRejectedValueOnce(new Error("network"));
    expect((await deleteAccount())?.text).toContain("could not delete");
    expect(clear).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("DeleteAccount", () => {
  it("shows the reason with the way out", () => {
    const show = (code?: string) => renderToStaticMarkup(<DeletionProblemNotice problem={deletionProblem(code)} />);
    expect(show("SUBSCRIPTION_ACTIVE")).toContain('href="/api/stripe/portal"');
    expect(show("SESSION_EXPIRED")).toContain("Sign in again");
    expect(show("SUBSCRIPTION_UNLINKED")).not.toContain("/api/stripe/portal");
    expect(show()).toContain("support@nirlo.app");
  });

  it("says what is deleted and waits for the confirmation", () => {
    const html = renderToStaticMarkup(<DeleteAccount initiallyOpen />);
    expect(html).toContain("cannot be undone");
    expect(html).toContain("Type DELETE to confirm");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });
});
