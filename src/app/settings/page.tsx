import type { Metadata } from "next";
import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { redirect } from "next/navigation";
import { headers as nextHeaders } from "next/headers";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { AgentBee } from "@/components/ui/Miella";
import { SOURCE_BEES } from "@/lib/mascot/miella-art";
import { Button } from "@/components/ui/button";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { auth } from "@/lib/auth/server";
import { isGithubSignInEnabled } from "@/lib/auth/github-sign-in";
import { linkErrorText } from "@/lib/auth/link-github";
import { ANDROID_APP_USER_AGENT } from "@/lib/mobile-app";
import { db } from "@/db";
import { githubConnections, userApiKeys } from "@/db/schema";
import {
  countUserMessagesToday,
  getGoogleConnectionByUserId,
  getMcpServersByUserId,
  getUserEntitlementByUserId,
} from "@/lib/data/db-helpers";
import { googleReconnectReason } from "@/lib/integrations/google-scopes";
import { scheduleErrorReport } from "@/lib/observability/logging";
import { anySectionFailed, loadSection } from "@/lib/settings/load-section";
import { SettingsIndex } from "@/components/settings/SettingsIndex";
import { SettingsLoadNotice } from "@/components/settings/SettingsLoadNotice";
import { SettingsNav, SettingsSection } from "@/components/settings/SettingsSection";
import { SETTINGS_TOP_ID } from "@/lib/settings/sections";
import { SettingsPreferences } from "@/components/settings/SettingsPreferences";
import { LocalDateTime } from "@/components/LocalDateTime";
import { AgentKeys } from "@/components/settings/AgentKeys";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { ConfirmEmailNotice } from "@/components/auth/ConfirmEmailNotice";
import { ProSaleNotice } from "@/components/pricing/ProSaleNotice";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { LinkGithub } from "@/components/settings/LinkGithub";
import { SignOutButton } from "@/components/settings/SignOutButton";
import { UsageMeter } from "@/components/settings/UsageMeter";
import { eq } from "drizzle-orm";
import { GithubRepoPicker } from "@/components/settings/GithubRepoPicker";
import { subscriptionRenews } from "@/lib/stripe/subscription-renewal";
import { PLANS, PRO_SALES_OPEN } from "@/lib/stripe/types";
import { isGithubAppConfigured } from "@/lib/integrations/github-app";
import {
  canManageBilling as canOpenBillingPortal,
  hasCancelableSubscription,
  hasNothingToPay,
  hasPaidSubscriptionEnded,
  isGithubShownConnected,
  showsBillingDetails,
} from "@/lib/settings/display-state";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { TRIAL_PRO_USED_TEXT } from "@/lib/chat/trial-notice";
import { getDollarBudgetStatus } from "@/lib/chat/cost-budgets";
import { getDailyLimitForMode } from "@/lib/chat/model-selection";
import { getWebSearchQuotaUsage } from "@/lib/chat/web-search-quota";
import { isWebSearchConfigured } from "@/lib/integrations/web-search";
import { listAgentActions } from "@/lib/data/agent-actions";
import type { ActionLogRow } from "@/lib/agent/action-log";
import { refusalReason } from "@/lib/agent/control";
import { externalActionDetail } from "@/lib/agent/external-actions";
import { getTranslator } from "@/lib/i18n/server";
import { sitePath } from "@/lib/i18n/site-path";
import { dateLocale, priceText, type Locale, type Message, type Translate } from "@/lib/i18n/translate";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  return { title: t("Settings — Nirlo"), description: t("Manage your account settings and billing information.") };
}

function formatDate(value: Date | null | undefined, locale: Locale): string {
  if (!value) return "—";
  return value.toLocaleDateString(dateLocale(locale), {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function loadSettingsSection<T>(section: string, task: () => Promise<T>, fallback: T) {
  return loadSection(section, task, fallback, scheduleErrorReport);
}

/** Actions shown on this page; the CSV export holds more. */
const AGENT_ACTIONS_SHOWN = 50;

const ACTION_STATUS_LABELS: Record<ActionLogRow["status"], Message> = {
  requested: "Requested",
  approved: "Approved",
  denied: "Denied",
  executed: "Done",
  failed: "Failed",
};

const ACTION_SOURCE_LABELS: Record<ActionLogRow["source"], Message> = {
  chat: "Chat",
  autopilot: "Autopilot",
  audit: "Account",
  "claude-code": "Claude Code",
};

function planLabel(plan: string, t: Translate): string {
  if (plan === "team") return PLANS.TEAM.name;
  if (plan === "pro") return PLANS.PRO.name;
  if (plan === "trial") return t("Trial");
  return "Free";
}

const SUBSCRIPTION_STATUSES = ["active", "past_due", "canceled", "unpaid", "incomplete", "expired"] as const satisfies readonly Message[];

function isSubscriptionStatus(status: string): status is (typeof SUBSCRIPTION_STATUSES)[number] {
  return SUBSCRIPTION_STATUSES.some((known) => known === status);
}

type IntegrationStatus = "configured" | "not-configured" | "managed" | "coming-soon";

function statusClasses(status: IntegrationStatus): string {
  if (status === "configured") return "bg-[var(--color-quill-green)]/15 text-quill-green";
  if (status === "managed") return "bg-quill-accent/15 text-quill-accent";
  return "bg-quill-surface-2 text-quill-muted";
}

function statusLabel(status: IntegrationStatus): Message {
  if (status === "configured") return "Configured";
  if (status === "managed") return "Managed";
  if (status === "coming-soon") return "Coming soon";
  return "Not configured";
}

function IntegrationRow({
  name,
  description,
  status,
  href,
  cta,
  t,
}: {
  name: string;
  description: string;
  status: IntegrationStatus;
  /** Left out when there is nothing to open yet: the row then has no button. */
  href?: string;
  cta?: string;
  t: Translate;
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-quill-border bg-quill-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">{name}</p>
          <span className={`px-2 py-0.5 text-[11px] rounded-full ${statusClasses(status)}`}>{t(statusLabel(status))}</span>
        </div>
        <p className="text-xs text-quill-muted mt-0.5">{description}</p>
      </div>
      {href && (
        <Button asChild variant="outline" size="sm" className="w-full sm:w-auto">
          <Link href={href}>{cta ?? t("Manage")}</Link>
        </Button>
      )}
    </div>
  );
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requestHeaders = await nextHeaders();
  const sessionData = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
  if (!sessionData?.user?.id) {
    redirect("/login?callbackUrl=/settings");
  }

  const { locale, t } = await getTranslator();
  const userId = sessionData.user.id;

  const loadEntitlement = resolveUserEntitlements({ userId, email: sessionData.user.email ?? "" });
  const loadAccess = loadEntitlement.then((resolved) => resolved.canUsePaidModes);

  const loadPlanRow = loadSettingsSection("entitlement", () => getUserEntitlementByUserId(userId), undefined);
  // Asked in Stripe for an active paid plan only. No answer from Stripe is not a failed section.
  const loadRenewal = loadPlanRow.then(({ value: row }) =>
    row?.stripeSubscriptionId && row.status === "active" && hasCancelableSubscription(row)
      ? subscriptionRenews(row.stripeSubscriptionId)
      : false,
  );

  const sections = await Promise.all([
    loadPlanRow,
    loadSettingsSection("google", () => getGoogleConnectionByUserId(userId), undefined),
    // Only whether the connection still works: the page never needs the decrypted token.
    loadSettingsSection(
      "github",
      () =>
        db.query.githubConnections.findFirst({
          columns: { accessTokenExpiresAt: true },
          where: eq(githubConnections.userId, userId),
        }),
      undefined,
    ),
    loadSettingsSection("mcp", () => getMcpServersByUserId(userId), []),
    loadSettingsSection("api-keys", () => db.query.userApiKeys.findMany({ where: eq(userApiKeys.userId, userId) }), []),
    loadSettingsSection(
      "budget",
      () => loadAccess.then((paid) => getDollarBudgetStatus(userId, paid ? "pro" : "free")),
      null,
    ),
    loadSettingsSection("agent-activity", () => listAgentActions(userId, AGENT_ACTIONS_SHOWN), null),
    loadSettingsSection("access", () => loadAccess, false),
    loadSettingsSection("messages-today", () => countUserMessagesToday(userId), null),
    loadSettingsSection(
      "web-searches",
      async () =>
        isWebSearchConfigured() ? getWebSearchQuotaUsage({ userId, hasPaidAccess: await loadAccess }) : null,
      null,
    ),
    loadSettingsSection("confirm-email", () => loadEntitlement.then((resolved) => resolved.confirmEmail === true), false),
    // Given by the settings of the server (PAID_USER_IDS, PAID_USER_EMAILS): no trial, no payment.
    // "env" without paid modes means that the plan could not be read, not that access was given.
    loadSettingsSection(
      "given-access",
      () => loadEntitlement.then((resolved) => resolved.source === "env" && resolved.canUsePaidModes),
      false,
    ),
    // Null hides the row: sign-in with GitHub is off, or the read failed.
    loadSettingsSection(
      "sign-in-methods",
      async () =>
        isGithubSignInEnabled()
          ? (await auth.api.listUserAccounts({ headers: requestHeaders })).some((account) => account.providerId === "github")
          : null,
      null,
    ),
  ]);
  const [
    { value: entitlement, failed: planRowFailed },
    { value: googleConnection },
    { value: githubConnection },
    { value: mcpServers },
    { value: apiKeys },
    { value: budgetStatus },
    { value: agentActions },
    { value: canUsePaidModes },
    { value: messagesToday },
    { value: webSearches },
    { value: confirmEmail },
    { value: isAccessGiven },
    { value: githubLinked },
  ] = sections;
  const someSectionFailed = anySectionFailed(sections);

  const isRenewing = await loadRenewal;

  // Without its row, an account may still have a subscription: Pro is shown, "nothing to pay" is not.
  const hasGivenPro = isAccessGiven && (planRowFailed || hasNothingToPay(entitlement));
  const activePlan = hasGivenPro ? "pro" : (entitlement?.plan ?? "free");
  const activeStatus = entitlement?.status ?? "active";
  const isTrial = activePlan === "trial";
  const paidSubscriptionEnded = hasPaidSubscriptionEnded(activePlan, activeStatus);
  // Set by the portal route when Stripe does not know the customer: the portal cannot open.
  const isBillingMissing = (await searchParams).billing === "missing";
  const canManageBilling = !isBillingMissing && canOpenBillingPortal(entitlement);
  const showCancelSubscription = !isBillingMissing && hasCancelableSubscription(entitlement);
  const githubConnected = isGithubShownConnected(githubConnection, isGithubAppConfigured());

  const googleStatus: IntegrationStatus =
    googleConnection && !googleReconnectReason(googleConnection.scopes) ? "configured" : "not-configured";
  // The same limits access-gates.ts enforces: every message of the day counts, whatever its mode.
  const modeLimits = {
    fast: getDailyLimitForMode("fast"),
    thinking: getDailyLimitForMode("thinking"),
    advanced: getDailyLimitForMode("advanced"),
  };
  const messageLimit = canUsePaidModes ? modeLimits.advanced : modeLimits.fast;
  const isFreePlan = activePlan === "free" && !canUsePaidModes;

  // A value the map does not know, for example an older row, is shown as it is.
  const statusText = isSubscriptionStatus(activeStatus) ? t(activeStatus) : activeStatus;
  const sourceText = (source: ActionLogRow["source"]) => (ACTION_SOURCE_LABELS[source] ? t(ACTION_SOURCE_LABELS[source]) : source);
  const sourceBee = (source: ActionLogRow["source"]) => {
    const color = SOURCE_BEES[source];
    return color ? <AgentBee color={color} /> : null;
  };
  const actionStatusText = (status: ActionLogRow["status"]) => (ACTION_STATUS_LABELS[status] ? t(ACTION_STATUS_LABELS[status]) : status);
  const refusalText = (row: ActionLogRow) => {
    const reason = refusalReason(row);
    return reason && t(reason);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-quill-bg text-quill-text md:flex-row">
      <DesktopSidebar />
      <SettingsNav />

      {/* The page scrolls inside this element, never as a whole: the Android app stretches a whole page, bottom bar included. */}
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-none">
        {/* Header: phones only, the sidebar replaces it */}
        <nav id={SETTINGS_TOP_ID} className="md:hidden border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link href="/agent" className="flex items-center gap-2.5">
            <NirloWordmark height={24} />
          </Link>
          <div className="flex items-center gap-3">
            <Button asChild variant="outline" size="sm">
              <Link href="/agent">{t("Back to Nirlo")}</Link>
            </Button>
            <AccountMenu compact />
          </div>
        </nav>

        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 md:max-w-190">
          <SettingsLoadNotice show={someSectionFailed} />
          {confirmEmail && <ConfirmEmailNotice email={sessionData.user.email} className="mb-8" />}
          <SettingsIndex plan={planLabel(activePlan, t)} usagePercent={budgetStatus?.percent ?? null} />

          <SettingsSection id="billing" title={t("Plan and usage")}>
            <div className="flex flex-col gap-7">
              <div>
                <h3 className="mb-2 px-1 text-sm text-quill-muted">{t("Your plan")}</h3>
                <div className="rounded-2xl border border-quill-border bg-quill-surface px-5 py-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">{t("{plan} plan", { plan: planLabel(activePlan, t) })}</p>
                      <p className="mt-0.5 text-sm text-quill-muted">
                        {hasGivenPro
                          ? !planRowFailed && t("Pro access given by Nirlo, nothing to pay.")
                          : paidSubscriptionEnded
                            ? t("Subscription ended. Your account is on the Free plan.")
                            : isTrial
                              ? t("Free trial of Pro, ends {date}", { date: formatDate(entitlement?.trialEndsAt, locale) })
                              : (
                                  <WebsiteOnly>
                                    {isFreePlan
                                      ? t("Higher limits with Pro.")
                                      : // Anyone paying while sales are paused pays the old price: Stripe shows it, not this page.
                                        PRO_SALES_OPEN &&
                                        t("€{price}/month", {
                                          price: priceText(
                                            (activePlan === "team" ? PLANS.TEAM : activePlan === "pro" ? PLANS.PRO : PLANS.FREE).price,
                                            locale,
                                          ),
                                        })}
                                  </WebsiteOnly>
                                )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {!isFreePlan && !hasGivenPro && (
                        <span
                          className={`px-2 py-1 text-xs rounded-full ${
                            activeStatus === "active"
                              ? "bg-[var(--color-quill-green)]/15 text-quill-green"
                              : activeStatus === "past_due"
                                ? "bg-quill-yellow/15 text-quill-text"
                                : "bg-quill-surface-2 text-quill-muted"
                          }`}
                        >
                          {statusText}
                        </span>
                      )}
                      <WebsiteOnly>
                        {canManageBilling ? (
                          <Button asChild variant="outline" className="h-10 rounded-xl">
                            {/* Not a Link: it would fetch the route, which redirects to Stripe, instead of opening it. */}
                            <a href="/api/stripe/portal">{t("Manage")}</a>
                          </Button>
                        ) : (
                          (isFreePlan || isTrial || (paidSubscriptionEnded && !hasGivenPro)) && (
                            <Button
                              asChild
                              className="h-10 rounded-xl bg-quill-text font-semibold text-quill-bg hover:bg-quill-text/90"
                            >
                              <Link href={sitePath(locale, "/pricing")}>{t("See plans")}</Link>
                            </Button>
                          )
                        )}
                      </WebsiteOnly>
                    </div>
                  </div>

                  {showsBillingDetails(entitlement) && (
                    <WebsiteOnly
                      inApp={
                        <p className="mt-4 border-t border-quill-border pt-4 text-sm text-quill-muted">
                          {t("Manage your subscription on the Nirlo website.")}
                        </p>
                      }
                    >
                      {null}
                    </WebsiteOnly>
                  )}

                  {isTrial && (
                    <p className="mt-4 border-t border-quill-border pt-4 text-sm text-quill-muted">
                      {t("No card, no charge: when the trial ends, your account moves to the Free plan.")}
                    </p>
                  )}

                  <WebsiteOnly>
                    <ProSaleNotice email={sessionData.user.email} onlyIfAsked className="mt-4 border-t border-quill-border pt-4" />
                  </WebsiteOnly>

                  {!hasGivenPro && showsBillingDetails(entitlement) && (
                    <div className="mt-4 space-y-3 border-t border-quill-border pt-4">
                      {!paidSubscriptionEnded && (
                        <div className="flex justify-between">
                          <span className="text-sm text-quill-muted">{t(isRenewing ? "Next billing date" : "Current period ends")}</span>
                          <span className="text-sm">{formatDate(entitlement?.paidEndsAt, locale)}</span>
                        </div>
                      )}
                      {canManageBilling && (
                        <WebsiteOnly>
                          <div className="flex justify-between">
                            <span className="text-sm text-quill-muted">{t("Payment method")}</span>
                            <span className="text-sm">{t("Managed in Stripe portal")}</span>
                          </div>
                        </WebsiteOnly>
                      )}
                      <div className="flex justify-between">
                        <span className="text-sm text-quill-muted">{t("Billing email")}</span>
                        <span className="text-sm">{sessionData.user.email ?? "—"}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {budgetStatus && (
                <div>
                  <h3 className="mb-2 px-1 text-sm text-quill-muted">{t("This month")}</h3>
                  <div className="rounded-2xl border border-quill-border bg-quill-surface">
                    {/* A percentage only: the dollar caps are internal. */}
                    <UsageMeter
                      label={t("Plan usage")}
                      value={t("{percent}% used", { percent: budgetStatus.percent })}
                      percent={budgetStatus.percent}
                      alert={budgetStatus.alert}
                      hint={
                        budgetStatus.exhausted
                          ? t("You have reached this month's usage limit. Chat and images resume on the 1st of next month (UTC).")
                          : budgetStatus.trialProUsed
                            ? t(TRIAL_PRO_USED_TEXT)
                            : t("Resets on the 1st of each month (UTC).")
                      }
                    />
                  </div>
                </div>
              )}

              {messagesToday !== null && (
                <div>
                  <h3 className="mb-2 px-1 text-sm text-quill-muted">{t("Today")}</h3>
                  <div className="divide-y divide-quill-border rounded-2xl border border-quill-border bg-quill-surface">
                    <UsageMeter
                      label={t("Messages")}
                      value={t("{used} of {limit}", { used: messagesToday, limit: messageLimit })}
                      percent={(messagesToday / Math.max(1, messageLimit)) * 100}
                      hint={t("All modes together.")}
                    />
                    {webSearches && (
                      <UsageMeter
                        label={t("Web searches")}
                        value={t("{used} of {limit}", { used: webSearches.used, limit: webSearches.limit })}
                        percent={(webSearches.used / Math.max(1, webSearches.limit)) * 100}
                        hint={t("{n} left today.", { n: webSearches.remaining })}
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Only for a paid plan with a Stripe subscription to cancel. */}
              {showCancelSubscription && (
                <WebsiteOnly>
                  <div>
                    <h3 className="mb-2 px-1 text-sm text-quill-red">{t("Danger Zone")}</h3>

                    <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-4">
                      <Button asChild variant="destructive" className="w-full">
                        <a href="/api/stripe/portal">{t("Cancel Subscription")}</a>
                      </Button>

                      <div className="text-xs text-quill-muted">
                        {t("Your plan remains active until the end of your current billing period. You can cancel or update billing in Stripe.")}
                      </div>
                    </div>
                  </div>
                </WebsiteOnly>
              )}
            </div>
          </SettingsSection>

          <SettingsSection id="limits" title={t("Daily limits")} desktopOnly>
            <h3 className="mb-2 px-1 text-sm text-quill-muted">{t("Messages per mode")}</h3>
            <DailyLimits limits={modeLimits} canUsePaidModes={canUsePaidModes} />
          </SettingsSection>

          <SettingsPreferences />

          {/* Account Section */}
          <SettingsSection id="account" title={t("Account")}>
            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-4">
              <div>
                <h3 className="text-lg font-semibold mb-2">{t("Email")}</h3>
                <p className="text-sm text-quill-muted">{sessionData.user.email ?? "—"}</p>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-2">{t("Account created")}</h3>
                <p className="text-sm text-quill-muted">
                  {formatDate(sessionData.user.createdAt ? new Date(sessionData.user.createdAt) : null, locale)}
                </p>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-2">{t("Subscription status")}</h3>
                <p className="text-sm text-quill-muted">
                  {t("{plan} plan {status}", { plan: planLabel(activePlan, t), status: statusText })}
                </p>
              </div>

              {githubLinked !== null && (
                <LinkGithub
                  linked={githubLinked}
                  inAndroidApp={requestHeaders.get("user-agent")?.includes(ANDROID_APP_USER_AGENT) ?? false}
                  refusal={linkErrorText(await searchParams)}
                />
              )}

              <SignOutButton />
              <DeleteAccount />
            </div>
          </SettingsSection>

          {/* Agent Activity Section */}
          <SettingsSection id="agent-activity" title={t("Agent activity")}>
            <p className="text-sm text-quill-muted mb-6">
              {t("What your agents did for you: tool calls in chats and Autopilot, actions of Claude Code, approvals and account changes. Read only.")}
            </p>

            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6">
              {agentActions === null ? (
                <p className="text-sm text-quill-muted">{t("The activity log is not available right now.")}</p>
              ) : agentActions.length === 0 ? (
                <p className="text-sm text-quill-muted">{t("No agent activity yet.")}</p>
              ) : (
                <>
                  <ul className="divide-y divide-quill-border sm:hidden">
                    {agentActions.map((row) => (
                      <li key={row.id} className="flex items-start justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="break-words font-mono text-[13px]">{row.action}</p>
                          {externalActionDetail(row) && (
                            <p className="mt-0.5 break-all font-mono text-xs text-quill-muted">{externalActionDetail(row)}</p>
                          )}
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-quill-muted">
                            {sourceBee(row.source)}
                            <span className="min-w-0">
                              {sourceText(row.source)} · <LocalDateTime iso={row.createdAt.toISOString()} />
                              {refusalText(row) && ` · ${refusalText(row)}`}
                            </span>
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-sm ${row.status === "failed" || row.status === "denied" ? "text-quill-red" : "text-quill-muted"}`}
                        >
                          {actionStatusText(row.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{t("Your {n} most recent agent actions", { n: AGENT_ACTIONS_SHOWN })}</caption>
                      <thead>
                        <tr className="text-left text-quill-muted border-b border-quill-border">
                          <th scope="col" className="py-2 pr-4 font-medium">
                            {t("When")}
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            {t("Where")}
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            {t("Action")}
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            {t("Status")}
                          </th>
                          <th scope="col" className="py-2 font-medium text-right">
                            {t("Duration")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {agentActions.map((row) => (
                          <tr key={row.id} className="border-b border-quill-border last:border-0">
                            <td className="py-2 pr-4 whitespace-nowrap"><LocalDateTime iso={row.createdAt.toISOString()} /></td>
                            <td className="py-2 pr-4">
                              <span className="flex items-center gap-2 whitespace-nowrap">
                                {sourceBee(row.source)}
                                {sourceText(row.source)}
                              </span>
                            </td>
                            <td className="py-2 pr-4 font-mono text-xs">
                              {row.action}
                              {externalActionDetail(row) && (
                                <span className="mt-0.5 block break-all text-quill-muted">{externalActionDetail(row)}</span>
                              )}
                            </td>
                            <td
                              className={`py-2 pr-4 ${row.status === "failed" || row.status === "denied" ? "text-quill-red" : ""}`}
                            >
                              {actionStatusText(row.status)}
                              {refusalText(row) && <span className="mt-0.5 block text-xs text-quill-muted">{refusalText(row)}</span>}
                            </td>
                            <td className="py-2 text-right whitespace-nowrap">
                              {row.durationMs == null ? "—" : `${(row.durationMs / 1000).toFixed(1)} s`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {agentActions !== null && (
                <div className="mt-4">
                  <Button asChild variant="outline" size="sm">
                    <a href="/api/me/agent-actions" download>
                      {t("Download CSV")}
                    </a>
                  </Button>
                </div>
              )}
            </div>
          </SettingsSection>

          {/* Connections Section */}
          <SettingsSection id="connections" title={t("Connections")}>
            <p className="text-sm text-quill-muted mb-6">{t("All integration and channel settings in one place.")}</p>

            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-8">
              <div>
                <h3 className="text-lg font-semibold mb-3">{t("Messaging Channels")}</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    t={t}
                    name="Telegram"
                    description={t("Connect your Telegram bot through OpenClaw or Hermes bridge")}
                    status="managed"
                    href="/agent?connect=openclaw"
                  />
                  <IntegrationRow
                    t={t}
                    name="Discord"
                    description={t("Route Discord workflows through your external agent bridge")}
                    status="managed"
                    href="/agent?connect=hermes"
                  />
                  <IntegrationRow
                    t={t}
                    name="Slack"
                    description={t("Searching and sending Slack messages is not available yet")}
                    status="coming-soon"
                  />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">{t("Productivity")}</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    t={t}
                    name={t("Google Account")}
                    description={t("Create Google Docs and folders in Workspace, and see your Calendar. Gmail is not included.")}
                    status={googleStatus}
                    href="/workspace"
                  />
                  <IntegrationRow
                    t={t}
                    name="Notion"
                    description={t("Reading Notion pages in the chat is not available yet")}
                    status="coming-soon"
                  />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">{t("Developer Tools")}</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    t={t}
                    name={t("GitHub Skill (MCP)")}
                    description={t("Working with GitHub issues in the chat is not available yet")}
                    status="coming-soon"
                  />
                  <IntegrationRow
                    t={t}
                    name="Linear"
                    description={t("Working with Linear issues in the chat is not available yet")}
                    status="coming-soon"
                  />
                  <IntegrationRow
                    t={t}
                    name={t("MCP Servers")}
                    description={t("Using the tools of MCP servers in the chat is not available yet")}
                    status="coming-soon"
                    // Only to remove servers saved before.
                    href={mcpServers.length > 0 ? "/mcp" : undefined}
                  />
                </div>

                <div className="mt-6 rounded-xl border border-quill-border bg-quill-surface px-4 py-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">{t("GitHub App (Publish & Pull)")}</p>
                      <p className="text-xs text-quill-muted mt-0.5">
                        {t("Push generated code to a branch and open a PR, or pull an existing repo into Canvas.")}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[11px] rounded-full shrink-0 ${
                        githubConnected
                          ? "bg-[var(--color-quill-green)]/15 text-quill-green"
                          : "bg-quill-surface-2 text-quill-muted"
                      }`}
                    >
                      {githubConnected ? t("Connected") : t("Not connected")}
                    </span>
                  </div>
                  <GithubRepoPicker />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">{t("Secrets and Keys")}</h3>
                <div className="space-y-3">
                  <AgentKeys
                    keys={apiKeys.map(({ id, label, createdAt, lastUsedAt }) => ({
                      id,
                      label,
                      created: createdAt?.toISOString() ?? null,
                      lastUsed: lastUsedAt?.toISOString() ?? null,
                    }))}
                  />
                  <IntegrationRow
                    t={t}
                    name={t("Webhooks and Triggers")}
                    description={t("Configure trigger flows through autopilot and external bridges")}
                    status="managed"
                    href="/autopilot"
                  />
                </div>
              </div>
            </div>
          </SettingsSection>
        </div>
      </main>
      <MobileTabBar />
    </div>
  );
}
