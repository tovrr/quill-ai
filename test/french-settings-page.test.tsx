import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AndroidAppProvider } from "@/components/AndroidApp";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";

const { cookie, google, mcp, entitlement, retrieve, request } = vi.hoisted(() => ({
  request: { userAgent: "", providers: ["google"] },
  mcp: { servers: [] as { status: string }[] },
  retrieve: vi.fn(),
  entitlement: { current: {} as Record<string, unknown>, source: "db", canUsePaidModes: true, fails: false },
  cookie: { value: undefined as string | undefined },
  google: { connection: undefined as { scopes: string } | undefined },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": request.userAgent }),
  cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// A portal renders nothing on the server: show the settings window in place.
vi.mock("@radix-ui/react-dialog", async (original) => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return { ...(await original<object>()), Portal: Pass, Overlay: Pass, Content: Pass };
});
vi.mock("@/lib/auth/server", () => ({
  auth: {
    api: {
      listUserAccounts: async () => request.providers.map((providerId) => ({ providerId })),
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
  getMcpServersByUserId: async () => mcp.servers,
  getUserEntitlementByUserId: async () => {
    if (entitlement.fails) throw new Error("database down");
    return entitlement.current;
  },
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: entitlement.canUsePaidModes, source: entitlement.source }) }));
vi.mock("@/lib/stripe/client", () => ({ stripeClient: { stripe: { subscriptions: { retrieve } } } }));
vi.mock("@/lib/observability/logging", async (original) => ({ ...(await original<object>()), scheduleErrorReport: vi.fn() }));
vi.mock("@/lib/chat/cost-budgets", () => ({ getDollarBudgetStatus: async () => ({ percent: 42, exceeded: false }) }));
vi.mock("@/lib/data/agent-actions", () => ({
  listAgentActions: async () => [
    { id: "a1", source: "chat", action: "web_search", status: "denied", durationMs: 20, createdAt: new Date("2026-12-01T12:00:00Z") },
    { id: "a2", source: "claude-code", action: "Bash", status: "executed", durationMs: 900, argsMasked: { command: "git status" }, createdAt: new Date("2026-12-01T12:01:00Z") },
  ],
}));

import SettingsPage, { generateMetadata } from "@/app/settings/page";
import { SettingsModal } from "@/components/ui/SettingsModal";

async function renderPage(search: Record<string, string> = {}, inApp = false) {
  const page = await SettingsPage({ searchParams: Promise.resolve(search) });
  return renderToStaticMarkup(
    <AndroidAppProvider value={inApp}>
      <LocaleProvider messages={cookie.value === "fr" ? FR : null}>{page}</LocaleProvider>
    </AndroidAppProvider>,
  );
}

/** The markup of one integration row: from its name to the next row. */
function row(html: string, name: string) {
  const start = html.indexOf(`>${name}<`);
  expect(start).toBeGreaterThan(-1);
  const next = html.indexOf('<p class="text-sm font-medium', start + 1);
  return html.slice(start, next === -1 ? undefined : next);
}

afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  request.userAgent = "";
  request.providers = ["google"];
  cookie.value = undefined;
  google.connection = undefined;
  mcp.servers = [{ status: "connected" }, { status: "error" }];
  entitlement.source = "db";
  entitlement.canUsePaidModes = true;
  entitlement.fails = false;
  retrieve.mockReset();
  entitlement.current = {
    plan: "pro",
    status: "past_due",
    paidEndsAt: new Date("2027-01-15T12:00:00Z"),
    trialEndsAt: null,
    stripeCustomerId: "cus_test",
  };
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

  it("shows no billing during a free trial, only what happens when it ends", async () => {
    expect(await renderPage()).toContain("Current period ends");
    entitlement.current = { plan: "trial", status: "active", trialEndsAt: new Date("2027-01-15T12:00:00Z") };
    const english = await renderPage();
    expect(english).toContain("Free trial of Pro, ends January 15, 2027");
    expect(english).toContain("No card, no charge: when the trial ends, your account moves to the Free plan.");
    expect(english).toContain("See plans");
    for (const text of ["Current period ends", "Payment method", "Managed in Stripe portal", "Billing email"]) expect(english).not.toContain(text);
    cookie.value = "fr";
    const french = await renderPage();
    expect(french).toContain("Sans carte, rien à payer\u00a0: à la fin de l’essai, votre compte passe à l’offre Free.");
    expect(french).not.toContain("Fin de la période en cours");
  });

  it("keeps the billing portal of a subscriber while sales are paused, without the new price", async () => {
    entitlement.current = { ...entitlement.current, plan: "pro", status: "active", stripeSubscriptionId: "sub_test", stripeCustomerId: "cus_test" } as typeof entitlement.current;
    const html = await renderPage();
    expect(html).toContain('href="/api/stripe/portal"');
    expect(html).not.toMatch(/14[.,]99|\/month/);
  });

  it("shows no button to a billing portal that cannot open", async () => {
    entitlement.current = { plan: "trial", status: "active", trialEndsAt: new Date("2027-01-15T12:00:00Z"), stripeCustomerId: "cus_old" } as typeof entitlement.current;
    const neverPaid = await renderPage();
    expect(neverPaid).not.toContain("/api/stripe/portal");
    expect(neverPaid).toContain("See plans");

    // Back from the portal: Stripe does not know this customer.
    entitlement.current = { plan: "pro", status: "active", stripeSubscriptionId: "sub_old", stripeCustomerId: "cus_old" } as typeof entitlement.current;
    expect(await renderPage()).toContain("/api/stripe/portal");
    const missing = await renderPage({ billing: "missing" });
    for (const text of ["/api/stripe/portal", "Payment method", "Managed in Stripe portal", "See plans"]) expect(missing).not.toContain(text);
    // An error of the moment does not hide it.
    expect(await renderPage({ billing: "error" })).toContain("/api/stripe/portal");
  });

  it("offers the plans to a former subscriber whose billing portal cannot open", async () => {
    entitlement.canUsePaidModes = false;
    entitlement.current = { ...entitlement.current, status: "canceled", stripeSubscriptionId: "sub_old" };
    const known = await renderPage();
    expect(known).toContain("/api/stripe/portal");
    expect(known).toContain("Managed in Stripe portal");
    expect(known).not.toContain("See plans");
    const missing = await renderPage({ billing: "missing" });
    expect(missing).toContain("Subscription ended. Your account is on the Free plan.");
    expect(missing).toContain("See plans");
    for (const text of ["/api/stripe/portal", "Managed in Stripe portal"]) expect(missing).not.toContain(text);
    // An access given by Nirlo has nothing to buy.
    entitlement.source = "env";
    entitlement.canUsePaidModes = true;
    expect(await renderPage({ billing: "missing" })).not.toContain("See plans");
  });

  it("shows an access given by Nirlo as Pro with nothing to pay, whatever its row says", async () => {
    entitlement.source = "env";
    for (const row of [
      { plan: "trial", status: "active", trialEndsAt: new Date("2026-12-01T12:00:00Z") },
      { plan: "free", status: "expired" },
      undefined,
    ]) {
      entitlement.current = row as typeof entitlement.current;
      const html = await renderPage();
      expect(html).toContain("Pro plan");
      expect(html).toContain("Pro access given by Nirlo, nothing to pay.");
      for (const text of ["Free trial of Pro", "No card, no charge", "See plans", "Current period ends", "/month"]) expect(html).not.toContain(text);
    }
  });

  it("does not call an access given when the plan could not be read", async () => {
    entitlement.source = "env";
    entitlement.canUsePaidModes = false;
    for (const row of [undefined, { plan: "trial", status: "active", trialEndsAt: new Date("2027-01-15T12:00:00Z") }, entitlement.current]) {
      entitlement.current = row as typeof entitlement.current;
      expect(await renderPage()).not.toContain("given by Nirlo");
    }
  });

  describe("the date of a paid plan", () => {
    const renewing = { status: "active", cancel_at_period_end: false, cancel_at: null, pause_collection: null };
    const subscribed = (status: string) => ({ ...entitlement.current, status, stripeSubscriptionId: "sub_test" });

    async function expectTitle(shown: "Next billing date" | "Current period ends") {
      const html = await renderPage();
      expect(html).toContain(shown);
      expect(html).not.toContain(shown === "Next billing date" ? "Current period ends" : "Next billing date");
      expect(html).toContain("January 15, 2027");
      expect(html).not.toContain("database down");
    }

    it("is the next billing date of a subscription that renews, in both languages", async () => {
      entitlement.current = subscribed("active");
      retrieve.mockResolvedValue(renewing);
      await expectTitle("Next billing date");
      expect(retrieve).toHaveBeenCalledWith("sub_test", undefined, { timeout: 2000, maxNetworkRetries: 0 });
      cookie.value = "fr";
      expect(await renderPage()).toContain("Prochaine facturation");
    });

    it("is the end of the period once the customer cancelled, or while Stripe bills nothing", async () => {
      entitlement.current = subscribed("active");
      for (const change of [
        { cancel_at_period_end: true },
        { cancel_at: 1798761600 },
        { pause_collection: { behavior: "void" } },
        { status: "canceled" },
      ]) {
        retrieve.mockResolvedValue({ ...renewing, ...change });
        await expectTitle("Current period ends");
      }
    });

    it("is the end of the period for a late payment, without asking Stripe", async () => {
      entitlement.current = subscribed("past_due");
      await expectTitle("Current period ends");
      expect(retrieve).not.toHaveBeenCalled();
    });

    it("is the end of the period when Stripe fails, does not know the subscription or is too slow", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      entitlement.current = subscribed("active");
      retrieve.mockRejectedValueOnce(new Error("Stripe is down"));
      await expectTitle("Current period ends");
      retrieve.mockRejectedValueOnce(Object.assign(new Error("No such subscription: sub_test"), { code: "resource_missing" }));
      await expectTitle("Current period ends");
      retrieve.mockReturnValueOnce(new Promise(() => {}));
      const start = Date.now();
      await expectTitle("Current period ends");
      expect(Date.now() - start).toBeLessThan(4000);
      expect(warn).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("sub_test");
      warn.mockRestore();
    });
  });

  it("never says nothing to pay next to billing rows, or when the subscription could not be read", async () => {
    entitlement.source = "env";
    const billing = ["Payment method", "Billing email", "Current period ends"];
    // A plan Stripe may still bill, even without a saved subscription.
    for (const status of ["active", "past_due"]) {
      entitlement.current = { ...entitlement.current, status };
      const html = await renderPage();
      expect(html).not.toContain("nothing to pay");
      for (const text of billing) expect(html).toContain(text);
    }
    entitlement.current = { ...entitlement.current, status: "canceled", stripeSubscriptionId: "sub_test" };
    const former = await renderPage();
    expect(former).toContain("Pro access given by Nirlo, nothing to pay.");
    for (const text of billing) expect(former).not.toContain(text);
    entitlement.fails = true;
    const unread = await renderPage();
    expect(unread).toContain("Pro plan");
    for (const text of ["nothing to pay", "/month", ...billing]) expect(unread).not.toContain(text);
  });

  it("still shows the billing of a subscriber whose access is also given", async () => {
    entitlement.source = "env";
    entitlement.current = { ...entitlement.current, stripeSubscriptionId: "sub_test" };
    const html = await renderPage();
    expect(html).toContain("Current period ends");
    expect(html).not.toContain("given by Nirlo");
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
    mcp.servers = [];
    expect(row(await renderPage(), "MCP Servers")).not.toContain("<a ");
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

  it("offers to link GitHub only when sign-in with GitHub is on", async () => {
    expect(await renderPage()).not.toContain("Sign in with GitHub");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_SECRET", "secret");
    cookie.value = "fr";
    const refused = await renderPage({ link: "github", error: "email_does_not_match" });
    expect(refused).toContain("Relier GitHub</button>");
    expect(refused).toContain("Ce compte GitHub utilise une autre adresse e-mail.");
    request.userAgent = "Mozilla/5.0 QuillAndroid/1.0";
    const inApp = await renderPage();
    expect(inApp).not.toContain("Relier GitHub</button>");
    expect(inApp).toContain("ouvrez nirlo.app dans votre navigateur");
    request.providers = ["google", "github"];
    expect(await renderPage()).toContain("GitHub est relié.");
  });
});

describe("/settings in the Android app (Google Play: no price, no purchase)", () => {
  const PURCHASE = /\/pricing|\/api\/stripe|\/month|\/mois|[$€]\s?\d|\d\s?[$€]|Stripe portal|portail Stripe|Higher limits with Pro|See plans|Voir les offres|Cancel Subscription/;
  const paid = { status: "active", paidEndsAt: new Date("2027-01-15T12:00:00Z"), stripeCustomerId: "cus_test", stripeSubscriptionId: "sub_test" };
  const accounts: [string, Record<string, unknown>, boolean][] = [
    ["free", { plan: "free", status: "active" }, false],
    ["trial", { plan: "trial", status: "active", trialEndsAt: new Date("2027-01-15T12:00:00Z") }, true],
    ["pro", { plan: "pro", ...paid }, true],
    ["team", { plan: "team", ...paid }, true],
    ["ended", { plan: "pro", ...paid, status: "canceled" }, false],
  ];

  it.each(accounts)("shows none of them to a %s account, in English and in French", async (_name, row, canUsePaidModes) => {
    entitlement.current = row;
    entitlement.canUsePaidModes = canUsePaidModes;
    retrieve.mockResolvedValue({ status: "active", cancel_at_period_end: false, cancel_at: null });
    for (const language of [undefined, "fr"]) {
      cookie.value = language;
      expect(await renderPage()).toMatch(PURCHASE);
      expect((await renderPage({}, true)).match(PURCHASE)).toBeNull();
    }
  });
});

describe("the settings window of the chat", () => {
  it("says that Pro is coming soon while sales are paused", () => {
    const show = (messages: typeof FR | null) =>
      renderToStaticMarkup(
        <AndroidAppProvider value={false}>
          <LocaleProvider messages={messages}>
            <SettingsModal open onClose={() => {}} initialSection="account" />
          </LocaleProvider>
        </AndroidAppProvider>,
      );
    expect(show(null)).toContain("Pro is coming soon");
    expect(show(null)).not.toContain("Upgrade");
    expect(show(FR)).toContain("Pro arrive bientôt");
  });
});
