import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";

const { cookie } = vi.hoisted(() => ({ cookie: { value: undefined as string | undefined } }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/server", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: { id: "u1", name: "Test", email: "test@example.com", createdAt: "2026-03-05T12:00:00Z" },
      }),
    },
  },
}));
vi.mock("@/db", () => ({
  db: {
    query: {
      githubConnections: { findFirst: async () => undefined },
      userSkills: { findMany: async () => [] },
      userApiKeys: { findMany: async () => [
        { id: "k1", label: "Portable", keyHash: "hash-not-shown", createdAt: new Date("2026-12-01T12:00:00Z"), lastUsedAt: null },
        { id: "k2", label: "Bureau", keyHash: "hash-not-shown", createdAt: new Date("2026-12-02T12:00:00Z"), lastUsedAt: new Date("2026-12-03T12:00:00Z") },
      ] },
    },
  },
}));
vi.mock("@/lib/data/db-helpers", () => ({
  countUserMessagesToday: async () => 3,
  getGoogleConnectionByUserId: async () => undefined,
  getMcpServersByUserId: async () => [{ status: "connected" }, { status: "error" }],
  getUserEntitlementByUserId: async () => ({
    plan: "pro",
    status: "past_due",
    paidEndsAt: new Date("2027-01-15T12:00:00Z"),
    trialEndsAt: null,
  }),
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: true }) }));
vi.mock("@/lib/chat/cost-budgets", () => ({ getDollarBudgetStatus: async () => ({ percent: 42, exceeded: false }) }));
vi.mock("@/lib/data/agent-actions", () => ({
  listAgentActions: async () => [
    { id: "a1", source: "chat", action: "web_search", status: "denied", durationMs: 20, createdAt: new Date("2026-12-01T12:00:00Z") },
    { id: "a2", source: "claude-code", action: "Bash", status: "executed", durationMs: 900, argsMasked: { command: "git status" }, createdAt: new Date("2026-12-01T12:01:00Z") },
  ],
}));

import SettingsPage, { generateMetadata } from "@/app/settings/page";

async function renderPage() {
  const page = await SettingsPage();
  return renderToStaticMarkup(<LocaleProvider messages={cookie.value === "fr" ? FR : null}>{page}</LocaleProvider>);
}

beforeEach(() => {
  cookie.value = undefined;
});

describe("/settings", () => {
  it("is in French when the language cookie says so, with dates and numbers in place", async () => {
    cookie.value = "fr";
    const html = await renderPage();
    for (const text of ["Offre Pro", "paiement en retard", "15 janvier 2027", "5 mars 2026", "42\u00a0% utilisés", "Refusé"]) {
      expect(html).toContain(text);
    }
    for (const text of ["Clés des agents", "Portable", "Jamais utilisée", "Dernière utilisation", "Claude Code", "git status"]) expect(html).toContain(text);
    expect(html).not.toContain("hash-not-shown");
    expect(html).toContain("Connectés\u00a0: 1 sur 2 configurés");
    expect(html).not.toMatch(/\{\w+\}/);
    expect((await generateMetadata()).title).toBe("Réglages — Nirlo");
  });

  it("stays in English without the cookie", async () => {
    const html = await renderPage();
    for (const text of ["Pro plan", "past_due", "January 15, 2027", "42% used", "Denied", "Agent keys", "Never used", "Claude Code", "git status"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Réglages");
  });
});
