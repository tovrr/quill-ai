import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const row = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@/lib/data/db-helpers", () => ({
  getUserEntitlementByUserId: async () => row.current,
  updateUserEntitlement: async (_: string, updates: object) => ({ ...row.current, ...updates }),
  createUserEntitlement: vi.fn(),
  getConfirmedEmailByUserId: async () => "ana@example.com",
}));

import { AndroidAppProvider } from "@/components/AndroidApp";
import { TrialNotice } from "@/components/agent/TrialNotice";
import { LocaleProvider } from "@/components/LocaleProvider";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { trialNoticeOf } from "@/lib/chat/trial-notice";
import { FR } from "@/lib/i18n/fr";

const DAY_MS = 24 * 60 * 60 * 1000;
const account = { userId: "u1", email: "ana@example.com" };
const noticeOf = async () => trialNoticeOf({ ...account, ...(await resolveUserEntitlements(account)) });

beforeEach(() => {
  vi.stubEnv("ALLOW_ALL_AUTH_MODES", "");
  vi.stubEnv("PAID_USER_IDS", "");
  vi.stubEnv("PAID_USER_EMAILS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("which message the account gets", () => {
  const trial = (daysLeft: number) => ({ plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + daysLeft * DAY_MS) });

  it.each([
    ["none while more than two days are left", trial(2.5), null],
    ["the first one in the last two days", trial(1.9), "ending"],
    ["the second one on the visit that ends the trial", trial(-0.1), "ended"],
    ["the second one on later visits", { plan: "free", status: "expired", trialEndsAt: null }, "ended"],
    ["its own one for an address that had its trial before", { plan: "free", status: "expired", trialStartedAt: null, trialEndsAt: null }, "used"],
    ["none with Pro", { plan: "pro", status: "active" }, null],
    ["none after a subscription that ended", { plan: "free", status: "canceled" }, null],
    ["none for a paid plan that expired", { plan: "pro", status: "expired" }, null],
  ])("is %s", async (_, entitlement, kind) => {
    row.current = entitlement;
    expect((await noticeOf())?.kind ?? null).toBe(kind);
  });

  it("is none without an account", () => {
    expect(trialNoticeOf({ trialEnded: true })).toBeNull();
  });
});

describe("the message", () => {
  const html = (kind: "ending" | "ended" | "used" | "pro-used", { french = false, inApp = false } = {}) =>
    renderToStaticMarkup(
      <AndroidAppProvider value={inApp}>
        <LocaleProvider messages={french ? FR : null}>
          <TrialNotice kind={kind} {...account} endsAt="2027-01-11T10:00:00.000Z" />
        </LocaleProvider>
      </AndroidAppProvider>,
    );

  it("gives the date and what changes, before the end", () => {
    expect(html("ending")).toContain("Your Pro trial ends on January 11, 2027. Your account then moves to the Free plan. Your chats and creations stay.");
    expect(html("ending", { french: true })).toContain("Votre essai de Pro se termine le 11 janvier 2027. Votre compte passera ensuite à l’offre Free.");
  });

  it("says that the Pro budget of the trial is spent and what goes on", () => {
    expect(html("pro-used")).toContain("The Pro usage of your trial is used up for this month. Nirlo continues in Fast mode.");
    expect(html("pro-used", { french: true })).toContain("La part Pro de votre essai est utilisée pour ce mois-ci. Nirlo continue en mode Rapide.");
  });

  it("says that the trial is over and that Pro is not on sale, after the end", () => {
    expect(html("ended")).toContain("it now follows its own permissions. Pro is not on sale yet.");
    expect(html("ended", { french: true })).toContain("il suit maintenant ses propres autorisations. Pro n’est pas encore en vente.");
    expect(html("ended", { french: true })).toContain('aria-label="Fermer"');
  });

  it("says that the address has had its trial", () => {
    expect(html("used")).toContain("This address has already had its free Pro trial. You are on the Free plan. Pro is not on sale yet.");
    expect(html("used", { french: true })).toContain("Cette adresse a déjà eu son essai gratuit de Pro. Vous êtes sur l’offre Free.");
  });

  it("does not speak of the sale in the Android app", () => {
    expect(html("ended", { inApp: true })).toContain("Your Pro trial has ended.");
    expect(html("ended", { inApp: true })).not.toContain("on sale");
  });
});
