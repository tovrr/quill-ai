import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  countUserMessagesToday: vi.fn(),
  resolveUserEntitlements: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({ countUserMessagesToday: mocks.countUserMessagesToday }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/integrations/web-search", () => ({ isWebSearchConfigured: () => false }));

import { GET } from "@/app/api/me/usage/route";
import { getDailyLimitForMode } from "@/lib/chat/model-selection";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function usageFor(canUsePaidModes: boolean, used: number) {
  mocks.getSession.mockResolvedValue({ user: { id: "u1", email: "" } });
  mocks.countUserMessagesToday.mockResolvedValue(used);
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes, planLabel: "x", source: "db" });
  const res = await GET();
  return res.json();
}

describe("/api/me/usage limits", () => {
  it("reports the limits that access-gates enforces (defaults 80 / 40 / 120)", async () => {
    vi.stubEnv("FREE_DAILY_MESSAGES", undefined as unknown as string);
    vi.stubEnv("THINK_DAILY_MESSAGES", undefined as unknown as string);
    vi.stubEnv("PRO_DAILY_MESSAGES", undefined as unknown as string);
    const body = await usageFor(false, 40);
    expect(body.limits).toEqual({
      fast: getDailyLimitForMode("fast"),
      thinking: getDailyLimitForMode("thinking"),
      advanced: getDailyLimitForMode("advanced"),
    });
    expect(body.limits).toEqual({ fast: 80, thinking: 40, advanced: 120 });
    expect(body.recommendedDailyLimit).toBe(80);
    expect(body.usagePercent).toBe(50);
  });

  it("follows the env overrides like the enforced limits do", async () => {
    vi.stubEnv("FREE_DAILY_MESSAGES", "10");
    vi.stubEnv("PRO_DAILY_MESSAGES", "200");
    const free = await usageFor(false, 5);
    expect(free.recommendedDailyLimit).toBe(10);
    const paid = await usageFor(true, 50);
    expect(paid.recommendedDailyLimit).toBe(200);
    expect(paid.usagePercent).toBe(25);
  });
});
