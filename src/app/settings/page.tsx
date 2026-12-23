import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { headers as nextHeaders } from "next/headers";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { Button } from "@/components/ui/button";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { auth } from "@/lib/auth/server";
import { db } from "@/db";
import { githubConnections, userApiKeys, userSkills } from "@/db/schema";
import {
  countUserMessagesToday,
  getGoogleConnectionByUserId,
  getMcpServersByUserId,
  getUserEntitlementByUserId,
} from "@/lib/data/db-helpers";
import { scheduleErrorReport } from "@/lib/observability/logging";
import { anySectionFailed, loadSection } from "@/lib/settings/load-section";
import { SettingsIndex } from "@/components/settings/SettingsIndex";
import { SettingsLoadNotice } from "@/components/settings/SettingsLoadNotice";
import { SettingsNav, SettingsSection } from "@/components/settings/SettingsSection";
import { SettingsPreferences } from "@/components/settings/SettingsPreferences";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { SignOutButton } from "@/components/settings/SignOutButton";
import { UsageMeter } from "@/components/settings/UsageMeter";
import { eq } from "drizzle-orm";
import { GithubRepoPicker } from "@/components/settings/GithubRepoPicker";
import { PLANS } from "@/lib/stripe/types";
import { isGithubAppConfigured } from "@/lib/integrations/github-app";
import {
  canManageBilling as canOpenBillingPortal,
  hasCancelableSubscription,
  hasPaidSubscriptionEnded,
  isGithubShownConnected,
} from "@/lib/settings/display-state";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { getDollarBudgetStatus } from "@/lib/chat/cost-budgets";
import { getDailyLimitForMode } from "@/lib/chat/model-selection";
import { getWebSearchQuotaUsage } from "@/lib/chat/web-search-quota";
import { isWebSearchConfigured } from "@/lib/integrations/web-search";
import { listAgentActions } from "@/lib/data/agent-actions";
import type { ActionLogRow } from "@/lib/agent/action-log";

export const metadata: Metadata = {
  title: "Settings — Nirlo",
  description: "Manage your account settings and billing information.",
};

function formatDate(value: Date | null | undefined): string {
  if (!value) return "—";
  return value.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function loadSettingsSection<T>(section: string, task: () => Promise<T>, fallback: T) {
  return loadSection(section, task, fallback, scheduleErrorReport);
}

/** Actions shown on this page; the CSV export holds more. */
const AGENT_ACTIONS_SHOWN = 20;

const ACTION_STATUS_LABELS: Record<ActionLogRow["status"], string> = {
  requested: "Requested",
  approved: "Approved",
  denied: "Denied",
  executed: "Done",
  failed: "Failed",
};

const ACTION_SOURCE_LABELS: Record<ActionLogRow["source"], string> = {
  chat: "Chat",
  autopilot: "Autopilot",
  audit: "Account",
};

function formatDateTime(value: Date): string {
  return value.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function planLabel(plan: string): string {
  if (plan === "team") return PLANS.TEAM.name;
  if (plan === "pro") return PLANS.PRO.name;
  if (plan === "trial") return "Trial";
  return "Free";
}

type IntegrationStatus = "configured" | "not-configured" | "managed";

function statusClasses(status: IntegrationStatus): string {
  if (status === "configured") return "bg-[var(--color-quill-green)]/15 text-quill-green";
  if (status === "managed") return "bg-quill-accent/15 text-quill-accent";
  return "bg-quill-surface-2 text-quill-muted";
}

function statusLabel(status: IntegrationStatus): string {
  if (status === "configured") return "Configured";
  if (status === "managed") return "Managed";
  return "Not configured";
}

function IntegrationRow({
  name,
  description,
  status,
  href,
  cta = "Manage",
}: {
  name: string;
  description: string;
  status: IntegrationStatus;
  href: string;
  cta?: string;
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-quill-border bg-quill-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">{name}</p>
          <span className={`px-2 py-0.5 text-[11px] rounded-full ${statusClasses(status)}`}>{statusLabel(status)}</span>
        </div>
        <p className="text-xs text-quill-muted mt-0.5">{description}</p>
      </div>
      <Button asChild variant="outline" size="sm" className="w-full sm:w-auto">
        <Link href={href}>{cta}</Link>
      </Button>
    </div>
  );
}

export default async function SettingsPage() {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    redirect("/login?callbackUrl=/settings");
  }

  const userId = sessionData.user.id;

  const loadAccess = resolveUserEntitlements({ userId, email: sessionData.user.email ?? "" }).then(
    (resolved) => resolved.canUsePaidModes,
  );

  const sections = await Promise.all([
    loadSettingsSection("entitlement", () => getUserEntitlementByUserId(userId), undefined),
    loadSettingsSection("google", () => getGoogleConnectionByUserId(userId), undefined),
    // Only whether a connection exists: the page never needs the decrypted token.
    loadSettingsSection(
      "github",
      () =>
        db.query.githubConnections.findFirst({ columns: { id: true }, where: eq(githubConnections.userId, userId) }),
      undefined,
    ),
    loadSettingsSection("mcp", () => getMcpServersByUserId(userId), []),
    loadSettingsSection("skills", () => db.query.userSkills.findMany({ where: eq(userSkills.userId, userId) }), []),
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
  ]);
  const [
    { value: entitlement },
    { value: googleConnection },
    { value: githubConnection },
    { value: mcpServers },
    { value: installedSkills },
    { value: apiKeys },
    { value: budgetStatus },
    { value: agentActions },
    { value: canUsePaidModes },
    { value: messagesToday },
    { value: webSearches },
  ] = sections;
  const someSectionFailed = anySectionFailed(sections);

  const activePlan = entitlement?.plan ?? "free";
  const activeStatus = entitlement?.status ?? "active";
  const billingDate = entitlement?.paidEndsAt ?? entitlement?.trialEndsAt ?? null;
  const paidSubscriptionEnded = hasPaidSubscriptionEnded(activePlan, activeStatus);
  const canManageBilling = canOpenBillingPortal(entitlement);
  const showCancelSubscription = hasCancelableSubscription(entitlement);
  const githubConnected = isGithubShownConnected(Boolean(githubConnection), isGithubAppConfigured());
  const configuredSkillIds = new Set(installedSkills.filter((skill) => skill.enabled).map((skill) => skill.skillId));

  const googleStatus: IntegrationStatus = googleConnection ? "configured" : "not-configured";
  const notionStatus: IntegrationStatus = configuredSkillIds.has("notion") ? "configured" : "not-configured";
  const githubStatus: IntegrationStatus = configuredSkillIds.has("github") ? "configured" : "not-configured";
  const slackStatus: IntegrationStatus = configuredSkillIds.has("slack") ? "configured" : "not-configured";
  const linearStatus: IntegrationStatus = configuredSkillIds.has("linear") ? "configured" : "not-configured";
  const mcpStatus: IntegrationStatus = mcpServers.length > 0 ? "configured" : "not-configured";
  const apiKeyStatus: IntegrationStatus = apiKeys.length > 0 ? "configured" : "not-configured";
  // The same limits access-gates.ts enforces: every message of the day counts, whatever its mode.
  const modeLimits = {
    fast: getDailyLimitForMode("fast"),
    thinking: getDailyLimitForMode("thinking"),
    advanced: getDailyLimitForMode("advanced"),
  };
  const messageLimit = canUsePaidModes ? modeLimits.advanced : modeLimits.fast;
  const isFreePlan = activePlan === "free" && !canUsePaidModes;
  const mcpConnectedCount = mcpServers.filter((server) => server.status === "connected").length;

  return (
    <div className="min-h-screen bg-quill-bg text-quill-text md:flex md:h-dvh md:overflow-hidden">
      <DesktopSidebar />
      <SettingsNav />

      {/* Header: phones only, the sidebar replaces it */}
      <nav className="md:hidden border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
        <Link href="/agent" className="flex items-center gap-2.5">
          <NirloWordmark height={24} />
        </Link>
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href="/agent">Back to Nirlo</Link>
          </Button>
          <AccountMenu compact />
        </div>
      </nav>

      <main className="min-w-0 flex-1 md:overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 pt-8 pb-28 sm:px-6 md:max-w-190 md:py-8">
          <SettingsLoadNotice show={someSectionFailed} />
          <SettingsIndex plan={planLabel(activePlan)} usagePercent={budgetStatus?.percent ?? null} />

          <SettingsSection id="billing" title="Plan and usage">
            <div className="flex flex-col gap-7">
              <div>
                <h3 className="mb-2 px-1 text-sm text-quill-muted">Your plan</h3>
                <div className="rounded-2xl border border-quill-border bg-quill-surface px-5 py-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold">{planLabel(activePlan)} plan</p>
                      <p className="mt-0.5 text-sm text-quill-muted">
                        {paidSubscriptionEnded
                          ? "Subscription ended. Your account is on the Free plan."
                          : activePlan === "trial"
                            ? `Free trial of Pro, ends ${formatDate(entitlement?.trialEndsAt)}`
                            : isFreePlan
                              ? "Higher limits with Pro."
                              : `$${(activePlan === "team" ? PLANS.TEAM : activePlan === "pro" ? PLANS.PRO : PLANS.FREE).price}/month`}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {!isFreePlan && (
                        <span
                          className={`px-2 py-1 text-xs rounded-full ${
                            activeStatus === "active"
                              ? "bg-[var(--color-quill-green)]/15 text-quill-green"
                              : activeStatus === "past_due"
                                ? "bg-quill-yellow/15 text-quill-yellow"
                                : "bg-quill-surface-2 text-quill-muted"
                          }`}
                        >
                          {activeStatus}
                        </span>
                      )}
                      {canManageBilling ? (
                        <Button asChild variant="outline" className="h-10 rounded-xl">
                          <Link href="/api/stripe/portal">Manage</Link>
                        </Button>
                      ) : (
                        isFreePlan && (
                          <Button
                            asChild
                            className="h-10 rounded-xl bg-quill-text font-semibold text-quill-bg hover:bg-quill-text/90"
                          >
                            <Link href="/pricing">See plans</Link>
                          </Button>
                        )
                      )}
                    </div>
                  </div>

                  {!isFreePlan && (
                    <div className="mt-4 space-y-3 border-t border-quill-border pt-4">
                      {!paidSubscriptionEnded && (
                        <div className="flex justify-between">
                          <span className="text-sm text-quill-muted">Next billing date</span>
                          <span className="text-sm">{formatDate(billingDate)}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-sm text-quill-muted">Payment method</span>
                        <span className="text-sm">Managed in Stripe portal</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm text-quill-muted">Billing email</span>
                        <span className="text-sm">{sessionData.user.email ?? "—"}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {budgetStatus && (
                <div>
                  <h3 className="mb-2 px-1 text-sm text-quill-muted">This month</h3>
                  <div className="rounded-2xl border border-quill-border bg-quill-surface">
                    {/* A percentage only: the dollar caps are internal. */}
                    <UsageMeter
                      label="Plan usage"
                      value={`${budgetStatus.percent}% used`}
                      percent={budgetStatus.percent}
                      alert={budgetStatus.alert}
                      hint={
                        budgetStatus.exhausted
                          ? "You have reached this month's usage limit. Chat and images resume on the 1st of next month (UTC)."
                          : "Resets on the 1st of each month (UTC)."
                      }
                    />
                  </div>
                </div>
              )}

              {messagesToday !== null && (
                <div>
                  <h3 className="mb-2 px-1 text-sm text-quill-muted">Today</h3>
                  <div className="divide-y divide-quill-border rounded-2xl border border-quill-border bg-quill-surface">
                    <UsageMeter
                      label="Messages"
                      value={`${messagesToday} of ${messageLimit}`}
                      percent={(messagesToday / Math.max(1, messageLimit)) * 100}
                      hint="All modes together."
                    />
                    {webSearches && (
                      <UsageMeter
                        label="Web searches"
                        value={`${webSearches.used} of ${webSearches.limit}`}
                        percent={(webSearches.used / Math.max(1, webSearches.limit)) * 100}
                        hint={`${webSearches.remaining} left today.`}
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Only for a paid plan with a Stripe subscription to cancel. */}
              {showCancelSubscription && (
                <div>
                  <h3 className="mb-2 px-1 text-sm text-quill-red">Danger Zone</h3>

                  <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-4">
                    <Button asChild variant="destructive" className="w-full">
                      <Link href="/api/stripe/portal">Cancel Subscription</Link>
                    </Button>

                    <div className="text-xs text-quill-muted">
                      Your plan remains active until the end of your current billing period. You can cancel or update
                      billing in Stripe.
                    </div>
                  </div>
                </div>
              )}
            </div>
          </SettingsSection>

          <SettingsSection id="limits" title="Daily limits" desktopOnly>
            <h3 className="mb-2 px-1 text-sm text-quill-muted">Messages per mode</h3>
            <DailyLimits limits={modeLimits} canUsePaidModes={canUsePaidModes} />
          </SettingsSection>

          <SettingsPreferences />

          {/* Account Section */}
          <SettingsSection id="account" title="Account">
            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-4">
              <div>
                <h3 className="text-lg font-semibold mb-2">Email</h3>
                <p className="text-sm text-quill-muted">{sessionData.user.email ?? "—"}</p>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-2">Account created</h3>
                <p className="text-sm text-quill-muted">
                  {formatDate(sessionData.user.createdAt ? new Date(sessionData.user.createdAt) : null)}
                </p>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-2">Subscription status</h3>
                <p className="text-sm text-quill-muted">
                  {planLabel(activePlan)} plan {activeStatus}
                </p>
              </div>

              <SignOutButton />
              <DeleteAccount />
            </div>
          </SettingsSection>

          {/* Agent Activity Section */}
          <SettingsSection id="agent-activity" title="Agent activity">
            <p className="text-sm text-quill-muted mb-6">
              What your agents did for you: tool calls in chats and Autopilot, approvals and account changes. Read only.
            </p>

            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6">
              {agentActions === null ? (
                <p className="text-sm text-quill-muted">The activity log is not available right now.</p>
              ) : agentActions.length === 0 ? (
                <p className="text-sm text-quill-muted">No agent activity yet.</p>
              ) : (
                <>
                  <ul className="divide-y divide-quill-border sm:hidden">
                    {agentActions.map((row) => (
                      <li key={row.id} className="flex items-start justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="break-words font-mono text-[13px]">{row.action}</p>
                          <p className="mt-0.5 text-xs text-quill-muted">
                            {ACTION_SOURCE_LABELS[row.source] ?? row.source} · {formatDateTime(row.createdAt)}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-sm ${row.status === "failed" || row.status === "denied" ? "text-quill-red" : "text-quill-muted"}`}
                        >
                          {ACTION_STATUS_LABELS[row.status] ?? row.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="w-full text-sm">
                      <caption className="sr-only">Your {AGENT_ACTIONS_SHOWN} most recent agent actions</caption>
                      <thead>
                        <tr className="text-left text-quill-muted border-b border-quill-border">
                          <th scope="col" className="py-2 pr-4 font-medium">
                            When
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            Where
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            Action
                          </th>
                          <th scope="col" className="py-2 pr-4 font-medium">
                            Status
                          </th>
                          <th scope="col" className="py-2 font-medium text-right">
                            Duration
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {agentActions.map((row) => (
                          <tr key={row.id} className="border-b border-quill-border last:border-0">
                            <td className="py-2 pr-4 whitespace-nowrap">{formatDateTime(row.createdAt)}</td>
                            <td className="py-2 pr-4">{ACTION_SOURCE_LABELS[row.source] ?? row.source}</td>
                            <td className="py-2 pr-4 font-mono text-xs">{row.action}</td>
                            <td
                              className={`py-2 pr-4 ${row.status === "failed" || row.status === "denied" ? "text-quill-red" : ""}`}
                            >
                              {ACTION_STATUS_LABELS[row.status] ?? row.status}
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
                      Download CSV
                    </a>
                  </Button>
                </div>
              )}
            </div>
          </SettingsSection>

          {/* Connections Section */}
          <SettingsSection id="connections" title="Connections">
            <p className="text-sm text-quill-muted mb-6">All integration and channel settings in one place.</p>

            <div className="bg-quill-surface rounded-2xl border border-quill-border p-6 space-y-8">
              <div>
                <h3 className="text-lg font-semibold mb-3">Messaging Channels</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    name="Telegram"
                    description="Connect your Telegram bot through OpenClaw or Hermes bridge"
                    status="managed"
                    href="/agent?connect=openclaw"
                  />
                  <IntegrationRow
                    name="Discord"
                    description="Route Discord workflows through your external agent bridge"
                    status="managed"
                    href="/agent?connect=hermes"
                  />
                  <IntegrationRow
                    name="Slack"
                    description="Channel automation via Skills and bridge tooling"
                    status={slackStatus}
                    href="/skills"
                  />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">Productivity</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    name="Google Account"
                    description="Access Gmail, Calendar, and Docs from Workspace"
                    status={googleStatus}
                    href="/workspace"
                  />
                  <IntegrationRow
                    name="Notion"
                    description="Read and update Notion pages and databases"
                    status={notionStatus}
                    href="/skills"
                  />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">Developer Tools</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    name="GitHub Skill (MCP)"
                    description="Code operations and repository workflows via Skills"
                    status={githubStatus}
                    href="/skills"
                  />
                  <IntegrationRow
                    name="Linear"
                    description="Issue tracking and cycle workflows"
                    status={linearStatus}
                    href="/skills"
                  />
                  <IntegrationRow
                    name="MCP Servers"
                    description={`${mcpConnectedCount} connected of ${mcpServers.length} configured`}
                    status={mcpStatus}
                    href="/mcp"
                  />
                </div>

                <div className="mt-6 rounded-xl border border-quill-border bg-quill-surface px-4 py-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">GitHub App (Publish & Pull)</p>
                      <p className="text-xs text-quill-muted mt-0.5">
                        Push generated code to a branch and open a PR, or pull an existing repo into Canvas.
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[11px] rounded-full shrink-0 ${
                        githubConnected
                          ? "bg-[var(--color-quill-green)]/15 text-quill-green"
                          : "bg-quill-surface-2 text-quill-muted"
                      }`}
                    >
                      {githubConnected ? "Connected" : "Not connected"}
                    </span>
                  </div>
                  <GithubRepoPicker />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">Secrets and Keys</h3>
                <div className="space-y-3">
                  <IntegrationRow
                    name="Mission API Keys"
                    description={`${apiKeys.length} key${apiKeys.length === 1 ? "" : "s"} available for agent ingest`}
                    status={apiKeyStatus}
                    href="/missions"
                    cta="Open Missions"
                  />
                  <IntegrationRow
                    name="Webhooks and Triggers"
                    description="Configure trigger flows through autopilot and external bridges"
                    status="managed"
                    href="/autopilot"
                  />
                </div>
              </div>
            </div>
          </SettingsSection>
        </div>
      </main>
      <MobileTabBar className="fixed inset-x-0 bottom-0 z-30" />
    </div>
  );
}
