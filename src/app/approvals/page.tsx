"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { ApprovalDetail, scheduleText, type ApprovalRun } from "@/components/approvals/ApprovalDetail";
import { AgentList, AgentRequests, useAgents } from "@/components/approvals/AgentApprovals";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Miella } from "@/components/ui/Miella";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { authClient } from "@/lib/auth/client";
import { APPROVAL_COPY, ApprovalCard } from "@/components/autopilot/ApprovalCard";
import {
  approvalQuestion,
  loadApprovalWorkflows,
  pendingApprovals,
  sendApproval,
  type ApprovalKind,
  type ApprovalWorkflow,
} from "@/lib/autopilot/pending-approvals";

export default function ApprovalsPage() {
  const t = useT();
  const systemText = useSystemText();
  const router = useRouter();
  const [signedIn, setSignedIn] = useState(false);
  const { state: agents, failed: agentsFailed, refresh: refreshAgents } = useAgents(signedIn);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [runs, setRuns] = useState<ApprovalRun[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const session = await authClient.getSession().catch(() => null);
      if (cancelled) return;
      if (!session?.data?.user) {
        router.push("/login?callbackUrl=/approvals");
        return;
      }
      setSignedIn(true);
      try {
        const loaded = await loadApprovalWorkflows();
        if (!cancelled) setWorkflows(loaded);
      } catch {
        if (!cancelled) setLoadFailed(true);
        return;
      }
      // The history only completes the detail: without it, approving still works.
      const runsRes = await fetch("/api/autopilot/runs?limit=50", { cache: "no-store" }).catch(() => null);
      const runsData = runsRes?.ok
        ? ((await runsRes.json().catch(() => null)) as { runs: ApprovalRun[] } | null)
        : null;
      if (!cancelled && runsData) setRuns(runsData.runs);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const approve = useCallback(async (workflow: ApprovalWorkflow, kind: ApprovalKind) => {
    if (!window.confirm(approvalQuestion(kind, workflow.name, t))) return;
    setBusyId(workflow.id);
    setNotice(null);
    const outcome = await sendApproval(workflow, kind);
    if (outcome.ok) {
      setWorkflows((prev) => prev?.map((w) => (w.id === workflow.id ? outcome.workflow : w)) ?? prev);
      setNotice({ text: t(APPROVAL_COPY[kind].done, { name: workflow.name }), error: false });
    } else {
      setNotice({ text: outcome.error, error: true });
    }
    setBusyId(null);
  }, [t]);

  const { blocked, dryRuns } = pendingApprovals(workflows ?? []);
  const groups: { title: string; kind: ApprovalKind; items: ApprovalWorkflow[] }[] = [
    { title: t("Waiting for you · {n}", { n: blocked.length }), kind: "policy", items: blocked },
    { title: t("Still a dry run · {n}", { n: dryRuns.length }), kind: "dry-run", items: dryRuns },
  ];

  const waiting = groups.flatMap((group) => group.items.map((workflow) => ({ workflow, kind: group.kind })));
  // The first one is open until another is chosen, and again once the chosen one is approved.
  const selected = waiting.find((entry) => entry.workflow.id === selectedId) ?? waiting[0];

  return (
    <div className="flex h-dvh bg-quill-bg text-quill-text">
      <DesktopSidebar approvalWaiting={workflows ? blocked.length + (agents?.requests.length ?? 0) > 0 : undefined} />
      <div
        className={`flex min-w-0 flex-1 flex-col ${selected ? "lg:max-w-95 lg:border-r lg:border-quill-border" : ""}`}
      >
        <header className="pt-safe shrink-0">
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between px-5 pb-2 pt-4">
            <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight">{t("Approvals")}</h1>
            <div className="md:hidden">
              <AccountMenu compact />
            </div>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-6 pt-2">
            <p
              role="status"
              className={`px-1 text-sm ${notice ? "" : "sr-only"} ${notice?.error ? "text-quill-red" : "text-quill-text"}`}
            >
              {notice && systemText(notice.text)}
            </p>

            {agents && <AgentRequests requests={agents.requests} refresh={refreshAgents} notify={setNotice} />}

            {loadFailed ? (
              <p className="px-1 text-sm text-quill-muted">
                {t("Approvals are not available right now. Please try again later.")}
              </p>
            ) : workflows === null ? (
              <p className="px-1 text-sm text-quill-muted">{t("Loading…")}</p>
            ) : blocked.length + dryRuns.length === 0 ? (
              agents?.requests.length ? null : (
              <div className="flex flex-col items-center px-1 pt-6 text-center">
                <Miella mood="happy" className="h-24 w-24" />
                <p className="mt-4 text-base font-medium">{t("Nothing is waiting for you.")}</p>
                <p className="mt-1 text-sm">{t("Miella is guarding the door.")}</p>
                <p className="mt-1 text-sm text-quill-muted">
                  {t("Actions of Claude Code and Autopilot workflows that need your approval appear here.")}
                </p>
              </div>
              )
            ) : (
              groups
                .filter((group) => group.items.length > 0)
                .map((group) => (
                  <section key={group.kind} className="flex flex-col gap-3">
                    <h2
                      className={`px-1 text-sm font-medium ${group.kind === "policy" ? "text-quill-honey-text" : "text-quill-muted"}`}
                    >
                      {group.title}
                    </h2>
                    {group.items.map((workflow) => (
                      <Fragment key={workflow.id}>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setSelectedId(workflow.id)}
                          aria-pressed={selected?.workflow.id === workflow.id}
                          className={`hidden h-auto w-full items-center justify-between gap-3 whitespace-normal rounded-xl bg-quill-surface px-4 py-3 text-left hover:bg-quill-surface-2 lg:flex ${
                            selected?.workflow.id === workflow.id ? "border-quill-text" : "border-quill-border"
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-[15px] font-semibold">{workflow.name}</span>
                            <span className="mt-0.5 block truncate text-[13px] font-normal text-quill-muted">
                              {group.kind === "policy" ? t("The allowed tools changed") : scheduleText(workflow, t)}
                            </span>
                          </span>
                          <ChevronRightIcon className="h-4 w-4 shrink-0 text-quill-muted" aria-hidden="true" />
                        </Button>
                        <div className="lg:hidden">
                          <ApprovalCard
                            workflow={workflow}
                            kind={group.kind}
                            busyId={busyId}
                            onApprove={(w, kind) => void approve(w, kind)}
                          />
                        </div>
                      </Fragment>
                    ))}
                  </section>
                ))
            )}

            {agents ? (
              <AgentList state={agents} refresh={refreshAgents} notify={setNotice} />
            ) : (
              agentsFailed && (
                <p className="px-1 text-sm text-quill-muted">
                  {t("Your agents are not available right now. Please try again later.")}
                </p>
              )
            )}

            <Link
              href="/settings#agent-activity"
              className={`px-1 py-3 text-sm text-quill-muted underline underline-offset-4 ${selected ? "lg:hidden" : ""}`}
            >
              {t("See agent activity")}
            </Link>
          </div>
        </main>
        <MobileTabBar />
      </div>
      {selected && (
        <div className="hidden min-w-0 flex-1 overflow-y-auto lg:block">
          <ApprovalDetail
            key={selected.workflow.id}
            workflow={selected.workflow}
            kind={selected.kind}
            text={APPROVAL_COPY[selected.kind].text}
            action={APPROVAL_COPY[selected.kind].action}
            runs={runs?.filter((run) => run.workflowId === selected.workflow.id).slice(0, 5) ?? null}
            saving={busyId === selected.workflow.id}
            disabled={busyId !== null}
            onApprove={() => void approve(selected.workflow, selected.kind)}
          />
        </div>
      )}
    </div>
  );
}
