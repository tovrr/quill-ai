"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeftIcon,
  Bars3Icon,
  BoltIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  ExclamationCircleIcon,
  PauseIcon,
  PencilSquareIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { Sidebar } from "@/components/layout/Sidebar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { WorkflowExamples } from "@/components/autopilot/WorkflowExamples";
import { useRunText, useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { ClampedText } from "@/components/ui/clamped-text";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { plainTextOfMarkdown } from "@/lib/ai/markdown-plain";
import { authClient } from "@/lib/auth/client";
import { readApiError } from "@/lib/autopilot/api-error";
import { editableFields, saveWorkflowEdit, type WorkflowFields } from "@/lib/autopilot/edit-workflow";
import { fillFromExample, type WorkflowExample } from "@/lib/autopilot/examples";
import { approvalQuestion } from "@/lib/autopilot/pending-approvals";
import { RUNNING_TEXT, runNowToast } from "@/lib/autopilot/run-now";
import { NETWORK_ERROR_MESSAGE, sendWorkflowStatus } from "@/lib/autopilot/status-change";
import { describeCron, parseWorkflowRequest, UNNAMED_WORKFLOW } from "@/lib/autopilot/natural-language";
import { showSavedChatOnce } from "@/lib/chat/saved-chat-event";
import type { Message, Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

interface Workflow {
  id: string;
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  status: "active" | "paused";
  /** "observe" is a dry run: it records what it would do and executes no tool. */
  mode: "observe" | "active";
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastRunStatus: "success" | "failed" | "refused" | null;
  createdAt: string;
}

interface Run {
  id: string;
  workflowId: string;
  status: "success" | "failed" | "refused";
  mode?: "observe" | "active";
  toolCalls?: { toolName: string }[] | null;
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

const CRON_TEMPLATES: { label: Message; value: string }[] = [
  { label: "Every day at 8am", value: "0 8 * * *" },
  { label: "Every Monday at 9am", value: "0 9 * * 1" },
  { label: "Every hour", value: "0 * * * *" },
  { label: "Every weekday at 7am", value: "0 7 * * 1-5" },
];

function formatRelativeTime(dateString: string | null, t: Translate): string {
  if (!dateString) return t("Never");
  const diff = Date.now() - new Date(dateString).getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (minutes < 1) return t("Just now");
  if (minutes < 60) return t("{n}m ago", { n: minutes });
  if (hours < 24) return t("{n}h ago", { n: hours });
  return t("{n}d ago", { n: days });
}

function formatUpcomingTime(dateString: string | null, t: Translate): string {
  if (!dateString) return "—";
  const diff = new Date(dateString).getTime() - Date.now();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (diff < 0) return t("Overdue");
  if (minutes < 60) return t("in {n}m", { n: minutes });
  if (hours < 24) return t("in {n}h", { n: hours });
  return t("in {n}d", { n: days });
}

type Toast = { message: string; tone: "success" | "error" };


const DEFAULT_FORM: WorkflowFields = {
  name: "",
  prompt: "",
  cronExpression: "0 8 * * *",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
};

export default function AutopilotPage() {
  const t = useT();
  const systemText = useSystemText();
  const runText = useRunText();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(true);
  const [showNewForm, setShowNewForm] = useState(false);
  const [form, setForm] = useState<WorkflowFields>(DEFAULT_FORM);
  // The workflow the form edits, with the draft of a new one to put back afterwards.
  const [editing, setEditing] = useState<{ workflow: Workflow; draft: WorkflowFields } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [actioningId, setActioningId] = useState<string | null>(null);
  // Apart from actioningId: a run lasts up to a minute, and an action on another workflow must
  // not free the buttons of this one.
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  const [requestText, setRequestText] = useState("");
  const [requestHint, setRequestHint] = useState<{ ok: boolean; text: string } | null>(null);

  // The form opens above the list, and an example's button disappears: the focus goes to its title,
  // which also brings the form into view. Not to a field: on a phone that opens the keyboard.
  const formTitleRef = useRef<HTMLHeadingElement>(null);
  const focusFormRef = useRef(false);
  useEffect(() => {
    if (!showNewForm || !focusFormRef.current) return;
    focusFormRef.current = false;
    formTitleRef.current?.focus();
  }, [showNewForm, editing]);

  // Session gate
  useEffect(() => {
    authClient.getSession().then((result) => {
      if (result?.data?.user) {
        setSessionStatus("authenticated");
      } else {
        setSessionStatus("unauthenticated");
        router.push("/login");
      }
    }).catch(() => {
      setSessionStatus("unauthenticated");
      router.push("/login");
    });
  }, [router]);

  useEffect(() => {
    if (sessionStatus !== "authenticated") return;

    let cancelled = false;
    async function loadData() {
      try {
        const [wRes, rRes] = await Promise.all([
          fetch("/api/autopilot/workflows", { cache: "no-store" }),
          fetch("/api/autopilot/runs?limit=20", { cache: "no-store" }),
        ]);
        if (wRes.ok) {
          const { workflows: w } = await wRes.json() as { workflows: Workflow[] };
          if (!cancelled) setWorkflows(w);
        }
        if (rRes.ok) {
          const { runs: r } = await rRes.json() as { runs: Run[] };
          if (!cancelled) setRuns(r);
        }
      } finally {
        if (!cancelled) setLoadingWorkflows(false);
      }
    }
    void loadData();
    return () => {
      cancelled = true;
    };
  }, [sessionStatus]);

  function showToast(message: string, tone: Toast["tone"] = "success") {
    setToast({ message, tone });
    // An error stays on screen longer: it is a sentence to read, not a confirmation.
    setTimeout(() => setToast(null), tone === "error" ? 6000 : 2500);
  }

  function handleFillFromRequest() {
    const result = parseWorkflowRequest(requestText);
    if (!result.ok && result.unsupportedMonthDay !== undefined) {
      setRequestHint({ ok: false, text: t("Day {day} does not exist in every month: pick a day from 1 to 28. The form was not changed.", { day: result.unsupportedMonthDay }) });
      return;
    }
    if (!result.ok) {
      const [what, more] = result.missing.map((m) =>
        m === "schedule" ? t("when it should run (e.g. “every Monday at 9am”)") : t("what it should do"),
      );
      const text = more
        ? t("Add {what} and {more}. The form was not changed.", { what, more })
        : t("Add {what}. The form was not changed.", { what });
      setRequestHint({ ok: false, text });
      return;
    }
    const { draft } = result;
    const name = draft.name === UNNAMED_WORKFLOW ? t(UNNAMED_WORKFLOW) : draft.name;
    setForm((f) => ({ ...f, ...draft, name }));
    const schedule = describeCron(draft.cronExpression, t) ?? result.schedule;
    const text = t("{schedule} ({timezone}). Review the fields below, then create.", { schedule, timezone: form.timezone });
    setRequestHint({ ok: true, text });
  }

  function handlePickExample(example: WorkflowExample) {
    setForm((f) => fillFromExample(f, example, t));
    setRequestText("");
    setRequestHint(null);
    setFormError(null);
    focusFormRef.current = true;
    setShowNewForm(true);
  }

  function handleEdit(workflow: Workflow) {
    setEditing({ workflow, draft: editing?.draft ?? form });
    setForm(editableFields(workflow));
    setFormError(null);
    focusFormRef.current = true;
    setShowNewForm(true);
  }

  function stopEditing() {
    if (!editing) return;
    setForm(editing.draft);
    setEditing(null);
  }

  function openNewForm() {
    stopEditing();
    setFormError(null);
    setShowNewForm(true);
  }

  function closeForm() {
    stopEditing();
    setFormError(null);
    setShowNewForm(false);
  }

  async function handleSaveEdit(workflow: Workflow) {
    setFormError(null);
    setFormSaving(true);
    const result = await saveWorkflowEdit(workflow, form, t);
    setFormSaving(false);
    if ("error" in result) {
      setFormError(result.error);
      return;
    }
    setWorkflows((prev) => prev.map((w) => (w.id === workflow.id ? result.workflow : w)));
    closeForm();
    showToast(t('"{name}" updated', { name: result.workflow.name }));
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (editing) return handleSaveEdit(editing.workflow);
    setFormError(null);
    setFormSaving(true);
    try {
      const res = await fetch("/api/autopilot/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json() as { workflow?: Workflow; error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Failed to create workflow");
        return;
      }
      if (data.workflow) {
        setWorkflows((prev) => [data.workflow!, ...prev]);
      }
      setForm(DEFAULT_FORM);
      setRequestText("");
      setRequestHint(null);
      setShowNewForm(false);
      showToast(t('"{name}" created as a dry run', { name: form.name }));
    } catch {
      setFormError(NETWORK_ERROR_MESSAGE);
    } finally {
      setFormSaving(false);
    }
  }

  async function handleTogglePause(workflow: Workflow) {
    setActioningId(workflow.id);
    const nextStatus = workflow.status === "active" ? "paused" : "active";
    const error = await sendWorkflowStatus(workflow, nextStatus, t);
    if (error) showToast(error, "error");
    else setWorkflows((prev) => prev.map((w) => (w.id === workflow.id ? { ...w, status: nextStatus } : w)));
    setActioningId(null);
  }

  // Switching a dry run to active is the owner's approval: the server stores the tool
  // policy in force at that moment, and a later change of policy refuses the runs.
  async function handleActivate(workflow: Workflow) {
    if (!window.confirm(approvalQuestion("dry-run", workflow.name, t))) return;
    setActioningId(workflow.id);
    try {
      const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "active" }),
      });
      if (res.ok) {
        setWorkflows((prev) => prev.map((w) => (w.id === workflow.id ? { ...w, mode: "active" } : w)));
        showToast(t('"{name}" is now active', { name: workflow.name }));
      } else {
        showToast(await readApiError(res, t('Could not switch "{name}" to active.', { name: workflow.name })), "error");
      }
    } catch {
      showToast(NETWORK_ERROR_MESSAGE, "error");
    } finally {
      setActioningId(null);
    }
  }

  // After a run was refused because the tools Autopilot may use changed.
  async function handleApprovePolicy(workflow: Workflow) {
    if (!window.confirm(approvalQuestion("policy", workflow.name, t))) return;
    setActioningId(workflow.id);
    try {
      const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvePolicy: true }),
      });
      if (res.ok) {
        setWorkflows((prev) => prev.map((w) => (w.id === workflow.id ? { ...w, lastRunStatus: null } : w)));
        showToast(t('"{name}" approved', { name: workflow.name }));
      } else {
        showToast(await readApiError(res, t('Could not approve "{name}".', { name: workflow.name })), "error");
      }
    } catch {
      showToast(NETWORK_ERROR_MESSAGE, "error");
    } finally {
      setActioningId(null);
    }
  }

  async function handleRunNow(workflow: Workflow) {
    setRunningIds((prev) => new Set(prev).add(workflow.id));
    try {
      const res = await fetch(`/api/autopilot/workflows/${workflow.id}/run`, {
        method: "POST",
      });
      if (!res.ok) {
        showToast(await readApiError(res, t('Could not run "{name}".', { name: workflow.name })), "error");
        return;
      }
      const data = await res.json() as { run?: Run; chatId?: string | null };
      const run = data.run;
      if (!run) {
        showToast(t('Could not run "{name}".', { name: workflow.name }), "error");
        return;
      }
      setRuns((prev) => [run, ...prev.slice(0, 19)]);
      // The status the server recorded: a refused run keeps "Approve and resume" on screen.
      setWorkflows((prev) =>
        prev.map((w) => (w.id === workflow.id ? { ...w, lastRunAt: run.startedAt, lastRunStatus: run.status } : w))
      );
      if (data.chatId) {
        // The run saved its result in a new chat: the sidebar shows it without a reload.
        void showSavedChatOnce(data.chatId, { current: false }, { isAuthenticated: true, updateTitle: () => {} });
      }
      const { message, tone } = runNowToast(workflow.name, run, Boolean(data.chatId), t);
      showToast(message, tone);
    } catch {
      showToast(NETWORK_ERROR_MESSAGE, "error");
    } finally {
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(workflow.id);
        return next;
      });
    }
  }

  async function handleDelete(workflow: Workflow) {
    if (!window.confirm(t('Delete "{name}"?', { name: workflow.name }))) return;
    setActioningId(workflow.id);
    try {
      const res = await fetch(`/api/autopilot/workflows/${workflow.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setWorkflows((prev) => prev.filter((w) => w.id !== workflow.id));
        if (editing?.workflow.id === workflow.id) closeForm();
        showToast(t('"{name}" deleted', { name: workflow.name }));
      }
    } finally {
      setActioningId(null);
    }
  }

  if (sessionStatus === "loading") {
    return (
      <div className="flex h-screen items-center justify-center bg-quill-bg">
        <div className="text-sm text-quill-muted">{t("Loading…")}</div>
      </div>
    );
  }

  const recentRunsByWorkflow = new Map<string, Run>();
  for (const run of runs) {
    if (!recentRunsByWorkflow.has(run.workflowId)) {
      recentRunsByWorkflow.set(run.workflowId, run);
    }
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-quill-bg text-quill-text">
      {/* Sidebar — mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setSidebarOpen(false)}
          />
          <div className="relative z-50 w-72 shrink-0 overflow-hidden border-r border-quill-border bg-quill-surface">
            <Sidebar onClose={() => setSidebarOpen(false)} />
          </div>
        </div>
      )}

      {/* Sidebar — desktop permanent */}
      <DesktopSidebar />

      {/* Main */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Header */}
        <header className="flex h-12 items-center gap-3 border-b border-quill-border bg-quill-surface px-4">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text md:hidden"
            onClick={() => setSidebarOpen(true)}
          >
            <Bars3Icon className="h-5 w-5" />
          </Button>

          <Link
            href="/agent"
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-quill-muted transition-colors md:flex hover:bg-quill-surface-2 hover:text-quill-text"
          >
            <ArrowLeftIcon className="h-4 w-4" />
          </Link>

          <div className="flex flex-1 items-center gap-2 min-w-0">
            <ClockIcon className="h-4 w-4 shrink-0 text-quill-accent" />
            <span className="truncate text-sm font-medium text-quill-text">Autopilot</span>
            <span className="hidden text-xs text-quill-muted sm:inline">{t("Recurring AI workflows")}</span>
          </div>

          <Button
            type="button"
            className="h-8 shrink-0 items-center gap-1.5 rounded-lg bg-quill-accent px-3 text-xs font-medium text-white hover:opacity-90"
            onClick={openNewForm}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span className="max-sm:sr-only">{t("New workflow")}</span>
          </Button>

          <AccountMenu compact />
        </header>

        {/* Content */}
        <main className="flex-1 overflow-y-auto overscroll-none p-4 sm:p-6">
          {/* New workflow form */}
          {showNewForm && (
            <div className="mb-6 rounded-xl border border-quill-border bg-quill-surface p-4">
              <div className="mb-4 flex items-center justify-between">
                <h2 ref={formTitleRef} tabIndex={-1} className="text-sm font-semibold text-quill-text outline-none">{editing ? t("Edit workflow") : t("New workflow")}</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 rounded-md text-quill-muted hover:text-quill-text"
                  onClick={closeForm}
                  disabled={formSaving}
                >
                  <XMarkIcon className="h-4 w-4" />
                </Button>
              </div>
              <form onSubmit={(e) => { void handleCreate(e); }} className="space-y-3">
                {!editing && (
                  <div className="rounded-lg border border-dashed border-quill-border p-3">
                    <label htmlFor="autopilot-request" className="mb-1 block text-xs font-medium text-quill-muted">
                      {t("Describe it in a sentence (optional)")}
                    </label>
                    <Textarea
                      id="autopilot-request"
                      rows={2}
                      value={requestText}
                      onChange={(e) => { setRequestText(e.target.value); setRequestHint(null); }}
                      placeholder={t("Every Monday, draft a weekly update for our clients in 200 words")}
                      className="w-full resize-none rounded-lg border-quill-border bg-quill-bg px-3 py-2 text-sm text-quill-text placeholder-quill-muted"
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!requestText.trim()}
                        onClick={handleFillFromRequest}
                        className="h-auto rounded-lg px-3 py-1.5 text-xs font-medium text-quill-text hover:bg-quill-surface-2 disabled:opacity-50"
                      >
                        {t("Fill the form")}
                      </Button>
                      {requestHint && (
                        <p className={`text-xs ${requestHint.ok ? "text-quill-muted" : "text-quill-accent"}`} aria-live="polite">
                          {requestHint.text}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium text-quill-muted">{t("Name")}</label>
                  <Input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder={t("Client update")}
                    className="w-full rounded-lg border-quill-border bg-quill-bg px-3 py-2 text-sm text-quill-text placeholder-quill-muted"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-quill-muted">{t("Prompt")}</label>
                  <Textarea
                    required
                    rows={3}
                    value={form.prompt}
                    onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
                    placeholder={t("Write a weekly client update in under 150 words. Put every fact I must add in [brackets].")}
                    className="w-full resize-none rounded-lg border-quill-border bg-quill-bg px-3 py-2 text-sm text-quill-text placeholder-quill-muted"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-quill-muted">{t("Schedule (cron)")}</label>
                    <Input
                      type="text"
                      required
                      value={form.cronExpression}
                      onChange={(e) => setForm((f) => ({ ...f, cronExpression: e.target.value }))}
                      placeholder="0 8 * * *"
                      className="w-full rounded-lg border-quill-border bg-quill-bg px-3 py-2 font-mono text-sm text-quill-text placeholder-quill-muted"
                    />
                    <p className="mt-1 text-xs text-quill-muted">
                      {describeCron(form.cronExpression, t) ?? t("Custom schedule")}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {CRON_TEMPLATES.map((template) => (
                        <Button
                          key={template.value}
                          type="button"
                          variant="ghost"
                          className="h-auto rounded px-1.5 py-0.5 text-xs text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text"
                          onClick={() => setForm((f) => ({ ...f, cronExpression: template.value }))}
                        >
                          {t(template.label)}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-quill-muted">{t("Timezone")}</label>
                    <Input
                      type="text"
                      value={form.timezone}
                      onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
                      placeholder="America/New_York"
                      className="w-full rounded-lg border-quill-border bg-quill-bg px-3 py-2 text-sm text-quill-text placeholder-quill-muted"
                    />
                  </div>
                </div>
                {formError && (
                  <p className="text-xs text-quill-accent">{systemText(formError)}</p>
                )}
                <div className="flex gap-2 pt-1">
                  <Button
                    type="submit"
                    disabled={formSaving}
                    className="h-auto items-center gap-1.5 rounded-lg bg-quill-accent px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {formSaving ? t("Saving…") : editing ? t("Save changes") : t("Create workflow")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto rounded-lg px-4 py-2 text-xs font-medium text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text"
                    onClick={closeForm}
                    disabled={formSaving}
                  >
                    {t("Cancel")}
                  </Button>
                </div>
              </form>
            </div>
          )}

          {/* Workflow list */}
          {loadingWorkflows && workflows.length === 0 ? (
            <div className="flex flex-col gap-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl border border-quill-border bg-quill-surface" />
              ))}
            </div>
          ) : workflows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center sm:py-16">
              <ClockIcon className="h-10 w-10 text-quill-muted" />
              <p className="text-sm font-medium text-quill-text">{t("No workflows yet")}</p>
              <p className="max-w-xs text-xs text-quill-muted">
                {t("Autopilot writes a text for you on a schedule, such as a draft or a checklist. It has no web access.")}
              </p>
              <Button
                type="button"
                className="mt-2 h-auto items-center gap-1.5 rounded-lg bg-quill-accent px-4 py-2 text-xs font-medium text-white hover:opacity-90"
                onClick={openNewForm}
              >
                <PlusIcon className="h-3.5 w-3.5" />
                {t("Create your first workflow")}
              </Button>
              {!showNewForm && <WorkflowExamples onPick={handlePickExample} />}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {workflows.map((workflow) => {
                const lastRun = recentRunsByWorkflow.get(workflow.id);
                const isRunning = runningIds.has(workflow.id);
                const isActioning = isRunning || actioningId === workflow.id;

                return (
                  <div
                    key={workflow.id}
                    className="group flex flex-col gap-3 rounded-xl border border-quill-border bg-quill-surface p-4 transition-colors hover:border-quill-border-2 sm:flex-row sm:items-start"
                  >
                    {/* Status dot */}
                    <div className="shrink-0 pt-0.5">
                      <span
                        className={`block h-2 w-2 rounded-full ${
                          workflow.status === "active" ? "bg-quill-green" : "bg-quill-muted"
                        }`}
                      />
                    </div>

                    {/* Workflow details */}
                    <div className="flex flex-1 flex-col gap-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-quill-text truncate">{workflow.name}</span>
                        <span className="text-xs text-quill-muted">
                          {describeCron(workflow.cronExpression, t) ?? workflow.cronExpression} ({workflow.timezone})
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                            workflow.status === "active"
                              ? "bg-quill-green/10 text-quill-green"
                              : "bg-quill-muted/10 text-quill-muted"
                          }`}
                        >
                          {workflow.status === "active" ? t("active|workflow") : t("paused")}
                        </span>
                        {workflow.mode === "observe" && (
                          <span className="rounded border border-quill-border px-1.5 py-0.5 text-xs font-medium text-quill-muted">
                            {t("dry run")}
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-xs text-quill-muted">{workflow.prompt}</p>
                      <div className="flex flex-wrap gap-3 pt-1 text-xs text-quill-muted">
                        <span className="flex items-center gap-1">
                          <ClockIcon className="h-3 w-3" />
                          {t("Last run: {time}", { time: formatRelativeTime(workflow.lastRunAt, t) })}
                        </span>
                        <span className="flex items-center gap-1">
                          <ChevronRightIcon className="h-3 w-3" />
                          {t("Next: {time}", { time: formatUpcomingTime(workflow.nextRunAt, t) })}
                        </span>
                        {workflow.lastRunStatus && (
                          <span
                            className={`flex items-center gap-1 ${
                              workflow.lastRunStatus === "success" ? "text-quill-green" : "text-quill-accent"
                            }`}
                          >
                            {workflow.lastRunStatus === "success" ? (
                              <CheckCircleIcon className="h-3 w-3" />
                            ) : (
                              <ExclamationCircleIcon className="h-3 w-3" />
                            )}
                            {t(workflow.lastRunStatus)}
                          </span>
                        )}
                      </div>

                      {workflow.mode === "observe" && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-quill-muted">
                          <span>{t("Runs record what they would do and execute nothing.")}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isActioning}
                            onClick={() => { void handleActivate(workflow); }}
                            className="h-7 rounded-lg px-2 text-xs"
                          >
                            {t("Switch to active")}
                          </Button>
                        </div>
                      )}
                      {workflow.lastRunStatus === "refused" && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-quill-accent">
                          <span>{t("The tools Autopilot may use changed. Nothing ran.")}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isActioning}
                            onClick={() => { void handleApprovePolicy(workflow); }}
                            className="h-7 rounded-lg px-2 text-xs"
                          >
                            {t("Approve and resume")}
                          </Button>
                        </div>
                      )}

                      {isRunning && (
                        <p role="status" className="pt-1 text-xs text-quill-muted">
                          {t(RUNNING_TEXT)}
                        </p>
                      )}

                      {/* Last run summary inline */}
                      {!isRunning && lastRun?.summary && (
                        <p className="mt-1 rounded-lg border border-quill-border bg-quill-bg px-2 py-1.5 text-xs text-quill-muted line-clamp-2">
                          {plainTextOfMarkdown(runText(lastRun.summary))}
                        </p>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        disabled={isActioning}
                        aria-label={workflow.status === "active" ? t("Pause workflow") : t("Resume workflow")}
                        variant="outline"
                        size="icon"
                        onClick={() => { void handleTogglePause(workflow); }}
                        className="h-7 w-7 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text disabled:opacity-40"
                      >
                        {workflow.status === "active" ? (
                          <PauseIcon className="h-3.5 w-3.5" />
                        ) : (
                          <PlayIcon className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        type="button"
                        disabled={isActioning || workflow.status !== "active"}
                        aria-label={t("Run workflow now")}
                        variant="outline"
                        size="icon"
                        onClick={() => { void handleRunNow(workflow); }}
                        className="h-7 w-7 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text disabled:opacity-40"
                      >
                        <BoltIcon className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        disabled={isActioning || formSaving}
                        aria-label={t("Edit workflow")}
                        variant="outline"
                        size="icon"
                        onClick={() => handleEdit(workflow)}
                        className="h-7 w-7 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text disabled:opacity-40"
                      >
                        <PencilSquareIcon className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        disabled={isActioning}
                        aria-label={t("Delete workflow")}
                        variant="outline"
                        size="icon"
                        onClick={() => { void handleDelete(workflow); }}
                        className="h-7 w-7 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-accent disabled:opacity-40"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Run history */}
          {runs.length > 0 && (
            <div className="mt-8">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-quill-muted">{t("Run history")}</h2>
              <div className="flex flex-col gap-2">
                {runs.slice(0, 10).map((run) => {
                  const workflow = workflows.find((w) => w.id === run.workflowId);
                  return (
                    <div
                      key={run.id}
                      className="flex items-start gap-3 rounded-lg border border-quill-border bg-quill-surface px-3 py-2.5"
                    >
                      <span className={`mt-0.5 shrink-0 ${run.status === "success" ? "text-quill-green" : "text-quill-accent"}`}>
                        {run.status === "success" ? (
                          <CheckCircleIcon className="h-4 w-4" />
                        ) : (
                          <ExclamationCircleIcon className="h-4 w-4" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-quill-text">
                            {workflow?.name ?? t("Unknown workflow")}
                          </span>
                          <span className="text-xs text-quill-muted">{formatRelativeTime(run.startedAt, t)}</span>
                          {run.mode === "observe" && <span className="text-xs text-quill-muted">{t("dry run")}</span>}
                        </div>
                        {run.summary && (
                          <ClampedText text={runText(run.summary)} markdown className="mt-0.5 text-xs text-quill-muted" />
                        )}
                        {run.toolCalls && run.toolCalls.length > 0 && (
                          <p className="mt-0.5 text-xs text-quill-muted line-clamp-1">
                            {t(run.mode === "observe" ? "Would call: {tools}" : "Called: {tools}", {
                              tools: run.toolCalls.map((call) => call.toolName).join(", "),
                            })}
                          </p>
                        )}
                        {run.errorMessage && run.errorMessage !== run.summary && (
                          <p className="mt-0.5 text-xs text-quill-accent line-clamp-1">{runText(run.errorMessage)}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </main>
        <MobileTabBar />
      </div>

      {/* Toast: a confirmation, or the error of a call that failed */}
      {toast && (
        <div
          role={toast.tone === "error" ? "alert" : "status"}
          className={`fixed bottom-6 max-md:bottom-24 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-lg border bg-quill-surface px-4 py-2 text-xs font-medium shadow-lg ${
            toast.tone === "error"
              ? "border-quill-accent/30 text-quill-accent"
              : "border-quill-green/30 text-quill-green"
          }`}
        >
          {systemText(toast.message)}
        </div>
      )}
    </div>
  );
}

