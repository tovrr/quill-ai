import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue #140, PR C: every paid plan must get the 'pro' budgets (context and tokens), not 'free'.

const mocks = vi.hoisted(() => ({
  resolveUserEntitlements: vi.fn(),
  countUserMessagesToday: vi.fn(),
  checkRateLimit: vi.fn(),
  searchConfigured: false,
  dbTotals: [] as number[],
}));

vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/data/db-helpers", () => ({ countUserMessagesToday: mocks.countUserMessagesToday }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/integrations/web-search", () => ({ isWebSearchConfigured: () => mocks.searchConfigured }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({ where: async () => [{ total: mocks.dbTotals.shift() ?? 0 }] }),
    }),
  },
}));

import { evaluateChatAccess } from "@/lib/chat/access-gates";
import { FR } from "@/lib/i18n/fr";
import { systemText } from "@/lib/i18n/system-texts";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import { CONTEXT_TOKEN_BUDGETS, TOKEN_BUDGETS, getContextTokenBudget, getTokenUsageStats } from "@/lib/chat/token-budgets";

const access = (selectedMode: "fast" | "thinking" = "fast") =>
  evaluateChatAccess({
    userId: "u1",
    userEmail: "u1@example.com",
    clientIp: "203.0.113.1",
    shouldPersist: true,
    selectedMode,
    effectiveWebSearchRequested: false,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.countUserMessagesToday.mockResolvedValue(0);
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  mocks.searchConfigured = false;
  mocks.dbTotals = [];
});

describe("budget tier of a signed-in user", () => {
  it.each([
    ["Pro", { canUsePaidModes: true, planLabel: "Pro", source: "db" }],
    ["Team", { canUsePaidModes: true, planLabel: "Team", source: "db" }],
    ["an active trial", { canUsePaidModes: true, planLabel: "Trial", source: "db" }],
  ])("%s gets the pro tier and the pro context budgets", async (_label, entitlement) => {
    mocks.resolveUserEntitlements.mockResolvedValue(entitlement);
    const result = await access();
    expect(result.userTier).toBe("pro");
    expect(getContextTokenBudget(result.userTier, "fast")).toBe(CONTEXT_TOKEN_BUDGETS.pro.fast);
    expect(getContextTokenBudget(result.userTier, "advanced")).toBe(CONTEXT_TOKEN_BUDGETS.pro.advanced);
  });

  it("a free user gets the free tier", async () => {
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false, planLabel: "Free", source: "db" });
    const result = await access();
    expect(result.userTier).toBe("free");
    expect(getContextTokenBudget(result.userTier, "fast")).toBe(CONTEXT_TOKEN_BUDGETS.free.fast);
  });
});

it("refuses a paid mode to a free user without inviting them to buy, while Pro is not on sale", async () => {
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false, planLabel: "Free", source: "db" });
  const { failure } = await access("thinking");
  expect(failure).toMatchObject({ status: 402, message: "Think and Pro are part of the Pro plan, which is not on sale yet." });
  expect(systemText(FR, failure?.message ?? "")).toBe("Réflexion et Pro font partie de l’offre Pro, qui n’est pas encore en vente.");
});

it("refuses a guest whose count could not be read, without saying that the daily limit is reached", async () => {
  const asGuest = () =>
    evaluateChatAccess({
      userId: "guest",
      userEmail: "",
      clientIp: "203.0.113.1",
      shouldPersist: false,
      selectedMode: "fast",
      effectiveWebSearchRequested: false,
    });
  mocks.checkRateLimit.mockResolvedValue({ allowed: false, unavailable: true });
  const { failure } = await asGuest();
  expect(failure).toMatchObject({ status: 503, errorCode: "rate_limit_unavailable" });
  expect(systemText(FR, failure?.message ?? "")).toBe("Nirlo n’a pas pu répondre à l’instant. Réessayez dans un moment.");
  mocks.checkRateLimit.mockResolvedValue({ allowed: false });
  expect((await asGuest()).failure).toMatchObject({ status: 429, errorCode: "guest_daily_quota_reached" });
});

it("refuses a web search whose count could not be read, without saying that the daily limit is reached", async () => {
  mocks.searchConfigured = true;
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false, tier: "free" });
  const withSearch = () =>
    evaluateChatAccess({
      userId: "u1",
      userEmail: "u1@example.com",
      clientIp: "203.0.113.1",
      shouldPersist: true,
      selectedMode: "fast",
      effectiveWebSearchRequested: true,
    });
  mocks.checkRateLimit.mockResolvedValue({ allowed: false, unavailable: true });
  expect((await withSearch()).failure).toEqual({
    status: 503,
    errorCode: "rate_limit_unavailable",
    message: LIMIT_UNAVAILABLE_MESSAGE,
  });
  mocks.checkRateLimit.mockResolvedValue({ allowed: false });
  expect((await withSearch()).failure).toMatchObject({ status: 429, errorCode: "web_search_daily_quota_reached" });
});

describe("getTokenUsageStats", () => {
  it("reports the limits of the tier it is given, not always free", async () => {
    mocks.dbTotals = [1_000, 5_000];
    const stats = await getTokenUsageStats("u1", "pro");
    expect(stats.tier).toBe("pro");
    expect(stats.daily).toEqual({ used: 1_000, limit: TOKEN_BUDGETS.pro.daily, remaining: TOKEN_BUDGETS.pro.daily - 1_000 });
    expect(stats.monthly.limit).toBe(TOKEN_BUDGETS.pro.monthly);
  });

  it("keeps the free limits for a free user", async () => {
    const stats = await getTokenUsageStats("u1", "free");
    expect(stats.daily.limit).toBe(TOKEN_BUDGETS.free.daily);
  });
});
