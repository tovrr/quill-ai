import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { headers as nextHeaders } from "next/headers";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { Button } from "@/components/ui/button";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { auth } from "@/lib/auth/server";
import { db } from "@/db";
import { githubConnections, userApiKeys, userSkills } from "@/db/schema";
import { getGoogleConnectionByUserId, getMcpServersByUserId, getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { scheduleErrorReport } from "@/lib/observability/logging";
import { anySectionFailed, loadSection } from "@/lib/settings/load-section";
import { SettingsIndex } from "@/components/settings/SettingsIndex";
import { SettingsLoadNotice } from "@/components/settings/SettingsLoadNotice";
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

  const sections = await Promise.all([
    loadSettingsSection("entitlement", () => getUserEntitlementByUserId(userId), undefined),
    loadSettingsSection("google", () => getGoogleConnectionByUserId(userId), undefined),
    // Only whether a connection exists: the page never needs the decrypted token.
    loadSettingsSection(
      "github",
      () => db.query.githubConnections.findFirst({ columns: { id: true }, where: eq(githubConnections.userId, userId) }),
      undefined,
    ),
    loadSettingsSection("mcp", () => getMcpServersByUserId(userId), []),
    loadSettingsSection("skills", () => db.query.userSkills.findMany({ where: eq(userSkills.userId, userId) }), []),
    loadSettingsSection("api-keys", () => db.query.userApiKeys.findMany({ where: eq(userApiKeys.userId, userId) }), []),
    loadSettingsSection(
      "budget",
      () =>
        resolveUserEntitlements({ userId, email: sessionData.user.email ?? "" }).then((resolved) =>
          getDollarBudgetStatus(userId, resolved.canUsePaidModes ? "pro" : "free"),
        ),
      null,
    ),
    loadSettingsSection("agent-activity", () => listAgentActions(userId, AGENT_ACTIONS_SHOWN), null),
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
  const mcpConnectedCount = mcpServers.filter((server) => server.status === "connected").length;

  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      {/* Header */}
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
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

      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-8 pb-28 md:pb-8">
        <SettingsLoadNotice show={someSectionFailed} />
        <SettingsIndex plan={planLabel(activePlan)} usagePercent={budgetStatus?.percent ?? null} />

        {/* Billing Section */}
        <div id="billing" className="mb-12 scroll-mt-4">
          <h2 className="text-2xl font-bold mb-6">Billing & Subscription</h2>

          <div className="bg-quill-surface-2 rounded-2xl border border-quill-border p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-semibold">{planLabel(activePlan)} plan</h3>
                <p className="text-sm text-quill-muted">
                  {paidSubscriptionEnded
                    ? "Subscription ended. Your account is on the Free plan."
                    : activePlan === "trial"
                      ? `Free trial of Pro, ends ${formatDate(entitlement?.trialEndsAt)}`
                      : `$${(activePlan === "team" ? PLANS.TEAM : activePlan === "pro" ? PLANS.PRO : PLANS.FREE).price}/month`}
                </p>
              </div>
              <div className="flex items-center gap-2">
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
                <Button asChild variant="outline" size="sm" disabled={!canManageBilling}>
                  <Link href={canManageBilling ? "/api/stripe/portal" : "#"}>Manage</Link>
                </Button>
              </div>
            </div>

            <div className="space-y-3">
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

            {budgetStatus && (
              <div className="mt-6 border-t border-quill-border pt-4">
                {/* A percentage only: the dollar caps are internal. */}
                <div className="flex justify-between">
                  <span className="text-sm text-quill-muted">Usage this month: {budgetStatus.percent}%</span>
                </div>
                <div
                  className="mt-2 h-2 w-full overflow-hidden rounded-full bg-quill-surface"
                  role="progressbar"
                  aria-label="Usage this month"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={budgetStatus.percent}
                >
                  <div
                    className={`h-full ${budgetStatus.alert ? "bg-quill-yellow" : "bg-[var(--color-quill-green)]"}`}
                    style={{ width: `${budgetStatus.percent}%` }}
                  />
                </div>
                <p className={`mt-2 text-xs ${budgetStatus.alert ? "text-quill-yellow" : "text-quill-muted"}`}>
                  {budgetStatus.exhausted
                    ? "You have reached this month's usage limit. Chat and images resume on the 1st of next month (UTC)."
                    : budgetStatus.alert
                      ? `You have used ${budgetStatus.percent}% of this month's usage.`
                      : "The limit resets on the 1st of each month (UTC)."}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Account Section */}
        <div className="mb-12">
          <h2 className="text-2xl font-bold mb-6">Account</h2>

          <div className="bg-quill-surface-2 rounded-2xl border border-quill-border p-6 space-y-4">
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
          </div>
        </div>

        {/* Agent Activity Section */}
        <div id="agent-activity" className="mb-12 scroll-mt-4">
          <h2 className="text-2xl font-bold mb-2">Agent activity</h2>
          <p className="text-sm text-quill-muted mb-6">
            What your agents did for you: tool calls in chats and Autopilot, approvals and account changes. Read only.
          </p>

          <div className="bg-quill-surface-2 rounded-2xl border border-quill-border p-6">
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
                      <th scope="col" className="py-2 pr-4 font-medium">When</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Where</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Action</th>
                      <th scope="col" className="py-2 pr-4 font-medium">Status</th>
                      <th scope="col" className="py-2 font-medium text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agentActions.map((row) => (
                      <tr key={row.id} className="border-b border-quill-border last:border-0">
                        <td className="py-2 pr-4 whitespace-nowrap">{formatDateTime(row.createdAt)}</td>
                        <td className="py-2 pr-4">{ACTION_SOURCE_LABELS[row.source] ?? row.source}</td>
                        <td className="py-2 pr-4 font-mono text-xs">{row.action}</td>
                        <td className={`py-2 pr-4 ${row.status === "failed" || row.status === "denied" ? "text-quill-red" : ""}`}>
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
        </div>

        {/* Connections Section */}
        <div id="connections" className="mb-12 scroll-mt-4">
          <h2 className="text-2xl font-bold mb-2">Connections</h2>
          <p className="text-sm text-quill-muted mb-6">All integration and channel settings in one place.</p>

          <div className="bg-quill-surface-2 rounded-2xl border border-quill-border p-6 space-y-8">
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
                      githubConnected ? "bg-[var(--color-quill-green)]/15 text-quill-green" : "bg-quill-surface-2 text-quill-muted"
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
        </div>

        {/* Danger Zone: only for a paid plan with a Stripe subscription to cancel. */}
        {showCancelSubscription && (
          <div className="mb-12">
            <h2 className="text-2xl font-bold mb-6 text-quill-red">Danger Zone</h2>

            <div className="bg-quill-surface-2 rounded-2xl border border-quill-border p-6 space-y-4">
              <Button asChild variant="destructive" className="w-full">
                <Link href="/api/stripe/portal">Cancel Subscription</Link>
              </Button>

              <div className="text-xs text-quill-muted">
                Your plan remains active until the end of your current billing period. You can cancel or update billing in
                Stripe.
              </div>
            </div>
          </div>
        )}
      </div>
      <MobileTabBar className="fixed inset-x-0 bottom-0 z-30" />
    </div>
  );
}
