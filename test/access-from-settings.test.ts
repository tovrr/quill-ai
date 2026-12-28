import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), entitlement: vi.fn() }));

vi.mock("@/db", () => ({
  db: { query: { users: { findFirst: mocks.user }, userEntitlements: { findFirst: mocks.entitlement } } },
}));

import { isListedAsPaid, resolveUserEntitlements } from "@/lib/auth/entitlements";

const listed = { userId: "u1", email: "Ana@example.com" };

beforeEach(() => {
  vi.stubEnv("ALLOW_ALL_AUTH_MODES", "");
  vi.stubEnv("PAID_USER_IDS", "");
  vi.stubEnv("PAID_USER_EMAILS", "ana@example.com");
  mocks.entitlement.mockResolvedValue({ userId: "u1", plan: "free", status: "active", trialEndsAt: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("access from the server's settings", () => {
  it.each([
    ["a confirmed address", { email: listed.email, emailVerified: true }, true],
    ["an address not confirmed", { email: listed.email, emailVerified: false }, false],
    ["an address with no answer on that", { email: listed.email, emailVerified: null }, false],
    ["another confirmed address", { email: "bob@example.com", emailVerified: true }, false],
    ["no account", undefined, false],
  ])("reads the list of addresses: %s", async (_name, user, access) => {
    mocks.user.mockResolvedValue(user);
    expect(await isListedAsPaid("u1")).toBe(access);
    expect(await resolveUserEntitlements(listed)).toMatchObject({
      canUsePaidModes: access,
      planLabel: access ? "Paid access" : "Free",
      source: access ? "env" : "db",
    });
  });

  it("reads the account only for an address of the list", async () => {
    await resolveUserEntitlements({ userId: "u1", email: "bob@example.com" });
    await resolveUserEntitlements({ userId: "u1" });
    vi.stubEnv("PAID_USER_EMAILS", "");
    await resolveUserEntitlements(listed);
    expect(await isListedAsPaid("u1")).toBe(false);
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it("gives no paid access when the account cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.user.mockRejectedValue(new Error("down"));
    expect(await resolveUserEntitlements(listed)).toMatchObject({ canUsePaidModes: false });
  });

  it("opens the paid modes to every account with ALLOW_ALL_AUTH_MODES, without naming it as paid", async () => {
    vi.stubEnv("ALLOW_ALL_AUTH_MODES", "true");
    vi.stubEnv("PAID_USER_EMAILS", "");
    expect(await resolveUserEntitlements(listed)).toMatchObject({ canUsePaidModes: true, source: "env" });
    expect(await isListedAsPaid("u1")).toBe(false);
  });

  it("keeps the list of account ids, whatever the address", async () => {
    vi.stubEnv("PAID_USER_IDS", "U1");
    expect(await resolveUserEntitlements(listed)).toMatchObject({ canUsePaidModes: true, source: "env" });
    expect(mocks.user).not.toHaveBeenCalled();
  });
});
