"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClockIcon } from "@heroicons/react/24/outline";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import {
  approvalPatch,
  pendingApprovals,
  type ApprovalKind,
  type ApprovalWorkflow,
} from "@/lib/autopilot/pending-approvals";

const COPY: Record<ApprovalKind, { text: string; action: string; done: string }> = {
  policy: {
    text: "The tools Autopilot may use changed. Nothing runs until you approve.",
    action: "Approve",
    done: "approved",
  },
  "dry-run": {
    text: "Dry run only. Once turned on, its next run executes for real.",
    action: "Turn on",
    done: "turned on",
  },
};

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
        const res = await fetch("/api/autopilot/workflows", { cache: "no-store" });
        if (!res.ok) throw new Error("load failed");
        const data = (await res.json()) as { workflows: ApprovalWorkflow[] };
        if (!cancelled) setWorkflows(data.workflows);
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
    setBusyId(workflow.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(approvalPatch(kind)),
      });
      if (!res.ok) throw new Error("approval failed");
      const data = (await res.json()) as { workflow: ApprovalWorkflow };
      setWorkflows((prev) => prev?.map((w) => (w.id === workflow.id ? data.workflow : w)) ?? prev);
      setNotice({ text: `"${workflow.name}" ${COPY[kind].done}.`, error: false });
    } catch {
      setNotice({ text: `Could not update "${workflow.name}". Please try again.`, error: true });
    } finally {
      setBusyId(null);
    }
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
                    <article key={workflow.id} className="rounded-2xl border border-quill-border bg-quill-surface p-4">
                      <p className="flex items-center gap-2 text-[13px] text-quill-muted">
                        <ClockIcon className="h-4 w-4" aria-hidden="true" />
                        Autopilot
                      </p>
                      <h3 className="mt-2 break-words text-[17px] font-semibold leading-snug">{workflow.name}</h3>
                      <p className="mt-1 text-sm text-quill-muted">{COPY[group.kind].text}</p>
                      <div className="mt-3 flex gap-2.5">
                        <Button asChild variant="outline" className="h-12 flex-1 rounded-xl text-[15px] font-semibold">
                          <Link href="/autopilot">Review</Link>
                        </Button>
                        <Button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void approve(workflow, group.kind)}
                          aria-label={`${COPY[group.kind].action} "${workflow.name}"`}
                          className="h-12 flex-1 rounded-xl bg-quill-text text-[15px] font-semibold text-quill-bg hover:bg-quill-text/90"
                        >
                          {busyId === workflow.id ? "Saving…" : COPY[group.kind].action}
                        </Button>
                      </div>
                    </article>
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
