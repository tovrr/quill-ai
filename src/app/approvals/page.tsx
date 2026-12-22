"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AccountMenu } from "@/components/layout/AccountMenu";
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
  const router = useRouter();
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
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
      try {
        const loaded = await loadApprovalWorkflows();
        if (!cancelled) setWorkflows(loaded);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const approve = useCallback(async (workflow: ApprovalWorkflow, kind: ApprovalKind) => {
    if (!window.confirm(approvalQuestion(kind, workflow.name))) return;
    setBusyId(workflow.id);
    setNotice(null);
    const outcome = await sendApproval(workflow, kind);
    if (outcome.ok) {
      setWorkflows((prev) => prev?.map((w) => (w.id === workflow.id ? outcome.workflow : w)) ?? prev);
      setNotice({ text: `"${workflow.name}" ${APPROVAL_COPY[kind].done}.`, error: false });
    } else {
      setNotice({ text: outcome.error, error: true });
    }
    setBusyId(null);
  }, []);

  const { blocked, dryRuns } = pendingApprovals(workflows ?? []);
  const groups: { title: string; kind: ApprovalKind; items: ApprovalWorkflow[] }[] = [
    { title: `Waiting for you · ${blocked.length}`, kind: "policy", items: blocked },
    { title: `Still a dry run · ${dryRuns.length}`, kind: "dry-run", items: dryRuns },
  ];

  return (
    <div className="flex h-dvh flex-col bg-quill-bg text-quill-text">
      <header className="pt-safe shrink-0">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between px-5 pb-2 pt-4">
          <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight">Approvals</h1>
          <AccountMenu compact />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-6 pt-2">
          <p
            role="status"
            className={`px-1 text-sm ${notice ? "" : "sr-only"} ${notice?.error ? "text-quill-red" : "text-quill-text"}`}
          >
            {notice?.text}
          </p>

          {loadFailed ? (
            <p className="px-1 text-sm text-quill-muted">Approvals are not available right now. Please try again later.</p>
          ) : workflows === null ? (
            <p className="px-1 text-sm text-quill-muted">Loading…</p>
          ) : blocked.length + dryRuns.length === 0 ? (
            <div className="px-1">
              <p className="text-base font-medium">Nothing is waiting for you.</p>
              <p className="mt-1 text-sm text-quill-muted">
                Autopilot workflows that need your approval appear here.
              </p>
            </div>
          ) : (
            groups
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <section key={group.kind} className="flex flex-col gap-3">
                  <h2 className="px-1 text-sm font-medium text-quill-muted">{group.title}</h2>
                  {group.items.map((workflow) => (
                    <ApprovalCard
                      key={workflow.id}
                      workflow={workflow}
                      kind={group.kind}
                      busyId={busyId}
                      onApprove={(w, kind) => void approve(w, kind)}
                    />
                  ))}
                </section>
              ))
          )}

          <Link href="/settings#agent-activity" className="px-1 py-3 text-sm text-quill-muted underline underline-offset-4">
            See agent activity
          </Link>
        </div>
      </main>
      <MobileTabBar />
    </div>
  );
}
