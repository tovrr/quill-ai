import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";

const { cookie, google } = vi.hoisted(() => ({
  cookie: { value: undefined as string | undefined },
  google: { connection: undefined as { scopes: string } | undefined },
}));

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
      userApiKeys: { findMany: async () => [
        { id: "k1", label: "Portable", keyHash: "hash-not-shown", createdAt: new Date("2026-12-01T12:00:00Z"), lastUsedAt: null },
        { id: "k2", label: "Bureau", keyHash: "hash-not-shown", createdAt: new Date("2026-12-02T12:00:00Z"), lastUsedAt: new Date("2026-12-03T12:00:00Z") },
      ] },
    },
  },
}));
vi.mock("@/lib/data/db-helpers", () => ({
  countUserMessagesToday: async () => 3,
  getGoogleConnectionByUserId: async () => google.connection,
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

/** The markup of one integration row: from its name to the next row. */
function row(html: string, name: string) {
  const start = html.indexOf(`>${name}<`);
  expect(start).toBeGreaterThan(-1);
  const next = html.indexOf('<p class="text-sm font-medium', start + 1);
  return html.slice(start, next === -1 ? undefined : next);
}

beforeEach(() => {
  cookie.value = undefined;
  google.connection = undefined;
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

  it("marks what is not available yet as coming soon, with no button", async () => {
    cookie.value = "fr";
    const html = await renderPage();
    for (const name of ["Slack", "Notion", "Linear"]) {
      expect(row(html, name)).toContain("Bientôt");
      expect(row(html, name)).not.toContain("<a ");
    }
  });

  it("marks MCP servers as coming soon, and still leads to the ones saved before", async () => {
    const servers = row(await renderPage(), "MCP Servers");
    expect(servers).toContain("Coming soon");
    expect(servers).toContain('href="/mcp"');
  });

  it("says what the Google connection covers, in both languages", async () => {
    const english = row(await renderPage(), "Google Account");
    expect(english).toContain(
      "Create Google Docs and folders in Workspace, and see your Calendar. Gmail is not included.",
    );
    expect(english).toContain('href="/workspace"');
    cookie.value = "fr";
    expect(await renderPage()).toContain(
      "Créez des documents Google Docs et des dossiers dans l’espace de travail, et consultez Agenda. Gmail n’est pas inclus.",
    );
  });

  it("shows Google as set up only with the reduced Drive access", async () => {
    google.connection = { scopes: "https://www.googleapis.com/auth/drive.readonly" };
    const old = row(await renderPage(), "Google Account");
    google.connection = { scopes: "https://www.googleapis.com/auth/drive.file" };
    const current = row(await renderPage(), "Google Account");
    expect(old).toContain("Not configured");
    expect(current).not.toContain("Not configured");
  });
});
