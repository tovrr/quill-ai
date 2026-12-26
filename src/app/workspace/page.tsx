"use client";

import { useState, useEffect, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeftIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUturnLeftIcon,
  Bars3Icon,
  CalendarIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  DocumentTextIcon,
  FolderIcon,
  MagnifyingGlassIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { Sidebar } from "@/components/layout/Sidebar";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useDateLocale, useSystemText, useT } from "@/components/LocaleProvider";
import { ConnectGooglePanel } from "@/components/workspace/ConnectGooglePanel";
import { authClient } from "@/lib/auth/client";
import type { Message, Translate } from "@/lib/i18n/translate";
import type { GoogleReconnectReason } from "@/lib/integrations/google-scopes";

export const dynamic = "force-dynamic";

export default function WorkspacePage() {
  const t = useT();
  return (
    <Suspense
      fallback={
        <div className="flex h-screen bg-quill-bg text-quill-muted items-center justify-center text-sm">{t("Loading…")}</div>
      }
    >
      <WorkspaceContent />
    </Suspense>
  );
}

type Tab = "docs" | "drive" | "calendar";

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink?: string;
  iconLink?: string;
}

interface CalendarEvent {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  htmlLink?: string;
  location?: string;
}

interface GoogleStatus {
  connected: boolean;
  /** Why the stored connection cannot be used, when there is one. */
  reconnect?: GoogleReconnectReason;
  email?: string;
  displayName?: string;
}

interface Snapshot {
  id: string;
  resourceType: "drive-file" | "google-doc";
  operation: "create" | "update" | "rename" | "move" | "delete";
  resourceId: string;
  createdAt: string;
  beforePayload?: { name?: string; text?: string };
  afterPayload?: { name?: string; text?: string };
}

type ModalState =
  | { type: "new-doc" }
  | { type: "edit-doc"; fileId: string; fileName: string; initialText: string; revisionId?: string }
  | { type: "new-folder" }
  | { type: "rename"; fileId: string; currentName: string }
  | null;

function formatModifiedTime(time: string, locale: string | undefined) {
  return new Date(time).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
}

function formatEventTime(event: CalendarEvent, locale: string | undefined) {
  const dt = event.start.dateTime ?? event.start.date;
  if (!dt) return "";
  if (event.start.date && !event.start.dateTime) {
    return new Date(event.start.date).toLocaleDateString(locale, { month: "short", day: "numeric" });
  }
  return new Date(dt).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const SNAPSHOT_TEXT: Record<Snapshot["resourceType"], Record<Snapshot["operation"], Message>> = {
  "google-doc": {
    create: "Created Doc: {name}",
    update: "Edited Doc: {name}",
    rename: "Renamed Doc: {before} → {after}",
    move: "Moved Doc: {name}",
    delete: "Deleted Doc: {name}",
  },
  "drive-file": {
    create: "Created Folder: {name}",
    update: "Edited Folder: {name}",
    rename: "Renamed Folder: {before} → {after}",
    move: "Moved Folder: {name}",
    delete: "Deleted Folder: {name}",
  },
};

function snapshotLabel(s: Snapshot, t: Translate): string {
  return t(SNAPSHOT_TEXT[s.resourceType][s.operation], {
    name: s.afterPayload?.name ?? s.beforePayload?.name ?? s.resourceId.slice(0, 8),
    before: s.beforePayload?.name ?? "?",
    after: s.afterPayload?.name ?? "?",
  });
}

function WorkspaceContent() {
  const t = useT();
  const systemText = useSystemText();
  const locale = useDateLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [tab, setTab] = useState<Tab>("docs");
  const [docs, setDocs] = useState<DriveFile[]>([]);
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  // Write / modal state
  const [modal, setModal] = useState<ModalState>(null);
  const [modalTitle, setModalTitle] = useState("");
  const [modalText, setModalText] = useState("");
  const [modalLoading, setModalLoading] = useState(false);

  // Snapshots state
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [rollingBack, setRollingBack] = useState<string | null>(null);

  useEffect(() => {
    authClient.getSession().then((s) => {
      if (!s?.data?.user) router.push("/login");
    });
  }, [router]);

  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (connected === "1") showToast(t("Google account connected successfully!"));
    if (error) showToast(t("Connection failed: {error}", { error: error.replace(/_/g, " ") }));
  }, [searchParams, t]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/google/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setStatus(data);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** What the server says about a failure, or its status. */
  function failure(error: string | undefined, status: number) {
    return error ? systemText(error) : status;
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  }

  const loadTab = useCallback(
    async (target: Tab, q = "") => {
      if (!status?.connected) return;
      setLoading(true);
      try {
        let url = "";
        if (target === "docs") url = `/api/google/docs?pageSize=30${q ? `&query=${encodeURIComponent(q)}` : ""}`;
        if (target === "drive") url = `/api/google/drive?pageSize=30${q ? `&query=${encodeURIComponent(q)}` : ""}`;
        if (target === "calendar") url = `/api/google/calendar/events?maxResults=20`;

        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();

        if (target === "docs") setDocs(data.files ?? []);
        if (target === "drive") setDriveFiles(data.files ?? []);
        if (target === "calendar") setEvents(data.items ?? []);
      } finally {
        setLoading(false);
      }
    },
    [status?.connected],
  );

  useEffect(() => {
    // loadTab is also the refresh path after every write action; it shows its spinner via setLoading(true).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on tab or connection change, not derivable state
    if (status?.connected) loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected, tab]);

  const loadSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    try {
      const res = await fetch("/api/google/workspace/snapshots?limit=20");
      if (res.ok) {
        const data = await res.json();
        setSnapshots(data.snapshots ?? []);
      }
    } finally {
      setSnapshotsLoading(false);
    }
  }, []);

  useEffect(() => {
    // loadSnapshots is also the refresh path after every write action; it shows its spinner via setSnapshotsLoading(true).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch when the panel opens, not derivable state
    if (snapshotsOpen && status?.connected) loadSnapshots();
  }, [snapshotsOpen, status?.connected, loadSnapshots]);

  async function handleDisconnect() {
    if (!confirm(t("Disconnect your Google account?"))) return;
    setDisconnecting(true);
    await fetch("/api/google/docs", { method: "DELETE" });
    setStatus({ connected: false });
    setDisconnecting(false);
    showToast(t("Google account disconnected"));
  }

  // ── Docs write actions ───────────────────────────────────────────────────────

  async function handleCreateDoc() {
    if (!modalTitle.trim()) return;
    setModalLoading(true);
    try {
      const res = await fetch("/api/google/docs/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: modalTitle.trim(), text: modalText || undefined }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(t("Failed to create document: {error}", { error: failure(err.error, res.status) }));
        return;
      }
      showToast(t("Document \"{name}\" created", { name: modalTitle.trim() }));
      setModal(null);
      setModalTitle("");
      setModalText("");
      await loadTab("docs");
      if (snapshotsOpen) await loadSnapshots();
    } finally {
      setModalLoading(false);
    }
  }

  async function handleOpenEditDoc(file: DriveFile) {
    setModalLoading(true);
    setModal({ type: "edit-doc", fileId: file.id, fileName: file.name, initialText: "", revisionId: undefined });
    try {
      const res = await fetch(`/api/google/docs/${file.id}`);
      if (res.ok) {
        const data = (await res.json()) as { text?: string; revisionId?: string };
        setModal({
          type: "edit-doc",
          fileId: file.id,
          fileName: file.name,
          initialText: data.text ?? "",
          revisionId: data.revisionId,
        });
        setModalText(data.text ?? "");
      } else {
        showToast(t("Could not load document content"));
        setModal(null);
      }
    } finally {
      setModalLoading(false);
    }
  }

  async function handleSaveEditDoc(fileId: string, revisionId?: string) {
    setModalLoading(true);
    try {
      const res = await fetch("/api/google/docs/write", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: fileId, text: modalText, requiredRevisionId: revisionId }),
      });
      if (res.status === 409) {
        const err = (await res.json().catch(() => ({}))) as { currentRevisionId?: string };
        showToast(
          t("Conflict: document edited elsewhere (revision {id}). Reload to retry.", { id: err.currentRevisionId ?? "?" }),
        );
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(t("Failed to save: {error}", { error: failure(err.error, res.status) }));
        return;
      }
      showToast(t("Document saved"));
      setModal(null);
      setModalText("");
      await loadTab("docs");
      if (snapshotsOpen) await loadSnapshots();
    } finally {
      setModalLoading(false);
    }
  }

  async function handleDeleteDoc(file: DriveFile) {
    if (!confirm(t("Delete \"{name}\"? This cannot be undone easily.", { name: file.name }))) return;
    const res = await fetch(`/api/google/docs/write?documentId=${encodeURIComponent(file.id)}`, { method: "DELETE" });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      showToast(t("Failed to delete: {error}", { error: failure(err.error, res.status) }));
      return;
    }
    showToast(t("Deleted \"{name}\"", { name: file.name }));
    setDocs((prev) => prev.filter((d) => d.id !== file.id));
    if (snapshotsOpen) await loadSnapshots();
  }

  // ── Drive write actions ──────────────────────────────────────────────────────

  async function handleCreateFolder() {
    if (!modalTitle.trim()) return;
    setModalLoading(true);
    try {
      const res = await fetch("/api/google/drive/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: modalTitle.trim() }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(t("Failed to create folder: {error}", { error: failure(err.error, res.status) }));
        return;
      }
      showToast(t("Folder \"{name}\" created", { name: modalTitle.trim() }));
      setModal(null);
      setModalTitle("");
      await loadTab("drive");
      if (snapshotsOpen) await loadSnapshots();
    } finally {
      setModalLoading(false);
    }
  }

  async function handleRenameFile(fileId: string, newName: string) {
    if (!newName.trim()) return;
    setModalLoading(true);
    try {
      const res = await fetch("/api/google/drive/write", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId, name: newName.trim() }),
      });
      if (res.status === 409) {
        showToast(t("Conflict: file was modified elsewhere. Refresh and retry."));
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(t("Failed to rename: {error}", { error: failure(err.error, res.status) }));
        return;
      }
      showToast(t("Renamed to \"{name}\"", { name: newName.trim() }));
      setModal(null);
      setModalTitle("");
      await loadTab("drive");
      if (snapshotsOpen) await loadSnapshots();
    } finally {
      setModalLoading(false);
    }
  }

  async function handleDeleteFile(file: DriveFile) {
    if (!confirm(t("Delete \"{name}\"?", { name: file.name }))) return;
    const res = await fetch(`/api/google/drive/write?fileId=${encodeURIComponent(file.id)}`, { method: "DELETE" });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      showToast(t("Failed to delete: {error}", { error: failure(err.error, res.status) }));
      return;
    }
    showToast(t("Deleted \"{name}\"", { name: file.name }));
    setDriveFiles((prev) => prev.filter((f) => f.id !== file.id));
    if (snapshotsOpen) await loadSnapshots();
  }

  // ── Rollback ─────────────────────────────────────────────────────────────────

  async function handleRollback(snapshotId: string) {
    if (!confirm(t("Roll back this change?"))) return;
    setRollingBack(snapshotId);
    try {
      const res = await fetch(`/api/google/workspace/snapshots/${snapshotId}/rollback`, { method: "POST" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(t("Rollback failed: {error}", { error: failure(err.error, res.status) }));
        return;
      }
      showToast(t("Rollback successful"));
      await loadTab(tab);
      await loadSnapshots();
    } finally {
      setRollingBack(null);
    }
  }

  // ── Modal helpers ─────────────────────────────────────────────────────────────

  function openModal(m: ModalState) {
    setModal(m);
    setModalTitle(m?.type === "rename" ? m.currentName : "");
    setModalText(m?.type === "edit-doc" ? m.initialText : "");
  }

  function closeModal() {
    setModal(null);
    setModalTitle("");
    setModalText("");
  }

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "docs", label: t("Docs|google"), icon: <DocumentTextIcon className="h-4 w-4" /> },
    { id: "drive", label: "Drive", icon: <FolderIcon className="h-4 w-4" /> },
    { id: "calendar", label: t("Calendar"), icon: <CalendarIcon className="h-4 w-4" /> },
  ];

  return (
    <div className="flex h-dvh overflow-hidden bg-quill-bg text-quill-text">
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-50 flex w-72 flex-col">
            <Sidebar onClose={() => setSidebarOpen(false)} />
          </div>
        </div>
      )}
      <DesktopSidebar from="lg" />

      <div className="flex flex-1 flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-quill-border px-4 py-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="lg:hidden rounded-lg"
            onClick={() => setSidebarOpen(true)}
          >
            <Bars3Icon className="h-5 w-5" />
          </Button>
          <Link
            href="/agent"
            className="hidden rounded-lg p-2 hover:bg-quill-surface text-quill-muted hover:text-quill-text transition-colors md:block"
          >
            <ArrowLeftIcon className="h-4 w-4" />
          </Link>
          <div className="flex-1 min-w-0">
            <h1 className="text-sm font-semibold truncate">Google Workspace</h1>
            <p className="text-xs text-quill-muted truncate">{t("Docs, Drive, and Calendar")}</p>
          </div>
          <AccountMenu compact="below-lg" />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto overscroll-none">
          {status === null ? (
            <div className="p-8 text-center text-quill-muted text-sm">{t("Loading…")}</div>
          ) : !status.connected ? (
            <ConnectGooglePanel
              reconnect={status.reconnect}
              disconnecting={disconnecting}
              onDisconnect={handleDisconnect}
            />
          ) : (
            <div className="flex flex-col h-full">
              {/* Account bar */}
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-quill-border bg-quill-surface">
                <div className="flex items-center gap-2">
                  <CheckCircleIcon className="h-4 w-4 text-quill-green" />
                  <span className="text-sm">{status.displayName ?? status.email}</span>
                  {status.email && status.displayName && (
                    <span className="text-xs text-quill-muted">({status.email})</span>
                  )}
                </div>
                <Button
                  onClick={handleDisconnect}
                  type="button"
                  variant="ghost"
                  disabled={disconnecting}
                  className="h-auto items-center gap-1 p-0 text-xs text-quill-muted hover:bg-transparent hover:text-red-400 disabled:opacity-50"
                >
                  <XMarkIcon className="h-3.5 w-3.5" />
                  {disconnecting ? t("Disconnecting…") : t("Disconnect")}
                </Button>
              </div>

              {/* Tabs + action button */}
              <div className="flex items-center gap-1 px-4 pt-3 pb-0 border-b border-quill-border">
                <div className="flex gap-1 flex-1">
                  {TABS.map((item) => (
                    <Button
                      key={item.id}
                      type="button"
                      variant="ghost"
                      onClick={() => setTab(item.id)}
                      className={`h-auto items-center justify-start gap-1.5 rounded-t-lg px-3 py-2 text-sm ${
                        tab === item.id
                          ? "border-b-2 border-quill-accent text-quill-text font-medium"
                          : "text-quill-muted hover:text-quill-text"
                      }`}
                    >
                      {item.icon}
                      {item.label}
                    </Button>
                  ))}
                </div>
                {tab === "docs" && (
                  <Button
                    onClick={() => openModal({ type: "new-doc" })}
                    type="button"
                    className="mb-1 h-auto items-center gap-1 rounded-lg bg-quill-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    {t("New Doc")}
                  </Button>
                )}
                {tab === "drive" && (
                  <Button
                    onClick={() => openModal({ type: "new-folder" })}
                    type="button"
                    className="mb-1 h-auto items-center gap-1 rounded-lg bg-quill-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    {t("New Folder")}
                  </Button>
                )}
              </div>

              {/* Search (docs + drive only) */}
              {(tab === "docs" || tab === "drive") && (
                <div className="px-4 pt-3 pb-2">
                  <div className="relative">
                    <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-quill-muted" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") loadTab(tab, query);
                      }}
                      className="w-full rounded-lg border-quill-border bg-quill-bg pl-9 pr-3 py-2 text-sm"
                      placeholder={tab === "docs" ? t("Search documents…") : t("Search files…")}
                    />
                  </div>
                </div>
              )}

              {/* File list */}
              <div className="flex-1 overflow-y-auto px-4 py-2">
                {loading ? (
                  <p className="text-sm text-quill-muted py-4">{t("Loading…")}</p>
                ) : tab === "calendar" ? (
                  events.length === 0 ? (
                    <p className="text-sm text-quill-muted py-4">{t("No upcoming events")}</p>
                  ) : (
                    <ul className="space-y-2">
                      {events.map((ev) => (
                        <li
                          key={ev.id}
                          className="flex items-start gap-3 rounded-lg border border-quill-border p-3 hover:bg-quill-surface transition-colors"
                        >
                          <CalendarIcon className="h-4 w-4 text-quill-muted mt-0.5 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium truncate">{ev.summary}</p>
                            <p className="text-xs text-quill-muted mt-0.5">{formatEventTime(ev, locale)}</p>
                            {ev.location && <p className="text-xs text-quill-muted truncate">{ev.location}</p>}
                          </div>
                          {ev.htmlLink && (
                            <a
                              href={ev.htmlLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-quill-muted hover:text-quill-text shrink-0"
                            >
                              <ArrowTopRightOnSquareIcon className="h-4 w-4" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )
                ) : tab === "docs" ? (
                  docs.length === 0 ? (
                    <p className="text-sm text-quill-muted py-4">
                      {query
                        ? t("No documents found")
                        : t("No documents yet. Documents you create in Nirlo appear here.")}
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {docs.map((f) => (
                        <li
                          key={f.id}
                          className="group flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-quill-surface transition-colors"
                        >
                          <DocumentTextIcon className="h-4 w-4 text-quill-muted shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm truncate">{f.name}</p>
                            <p className="text-xs text-quill-muted">{formatModifiedTime(f.modifiedTime, locale)}</p>
                          </div>
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => handleOpenEditDoc(f)}
                              aria-label={t("Edit content")}
                              className="h-6 w-6 rounded p-0 text-quill-muted hover:bg-quill-border hover:text-quill-text"
                            >
                              <PencilIcon className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => handleDeleteDoc(f)}
                              aria-label={t("Delete document")}
                              className="h-6 w-6 rounded p-0 text-quill-muted hover:bg-quill-border hover:text-red-400"
                            >
                              <TrashIcon className="h-3.5 w-3.5" />
                            </Button>
                            {f.webViewLink && (
                              <a
                                href={f.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded p-1 hover:bg-quill-border text-quill-muted hover:text-quill-text"
                              >
                                <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )
                ) : driveFiles.length === 0 ? (
                  <p className="text-sm text-quill-muted py-4">
                    {query ? t("No files found") : t("No files yet. Only files created in Nirlo appear here.")}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {driveFiles.map((f) => (
                      <li
                        key={f.id}
                        className="group flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-quill-surface transition-colors"
                      >
                        {f.iconLink ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={f.iconLink} alt="" className="h-4 w-4 shrink-0" />
                        ) : (
                          <FolderIcon className="h-4 w-4 text-quill-muted shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm truncate">{f.name}</p>
                          <p className="text-xs text-quill-muted">{formatModifiedTime(f.modifiedTime, locale)}</p>
                        </div>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => openModal({ type: "rename", fileId: f.id, currentName: f.name })}
                            aria-label={t("Rename")}
                            className="h-6 w-6 rounded p-0 text-quill-muted hover:bg-quill-border hover:text-quill-text"
                          >
                            <PencilIcon className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => handleDeleteFile(f)}
                            aria-label={t("Delete")}
                            className="h-6 w-6 rounded p-0 text-quill-muted hover:bg-quill-border hover:text-red-400"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </Button>
                          {f.webViewLink && (
                            <a
                              href={f.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded p-1 hover:bg-quill-border text-quill-muted hover:text-quill-text"
                            >
                              <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Recent Changes / Snapshots panel */}
              <div className="border-t border-quill-border">
                <Button
                  onClick={() => setSnapshotsOpen((o) => !o)}
                  type="button"
                  variant="ghost"
                  className="h-auto w-full items-center justify-start gap-2 px-4 py-2.5 text-xs text-quill-muted hover:text-quill-text"
                >
                  {snapshotsOpen ? (
                    <ChevronDownIcon className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRightIcon className="h-3.5 w-3.5" />
                  )}
                  <ClockIcon className="h-3.5 w-3.5" />
                  {t("Recent Changes")}
                </Button>
                {snapshotsOpen && (
                  <div className="px-4 pb-3 max-h-48 overflow-y-auto">
                    {snapshotsLoading ? (
                      <p className="text-xs text-quill-muted py-2">{t("Loading…")}</p>
                    ) : snapshots.length === 0 ? (
                      <p className="text-xs text-quill-muted py-2">{t("No recent changes")}</p>
                    ) : (
                      <ul className="space-y-1">
                        {snapshots.map((s) => (
                          <li key={s.id} className="flex items-center gap-2 text-xs py-1">
                            <span className="flex-1 text-quill-muted truncate">{snapshotLabel(s, t)}</span>
                            <span className="text-quill-muted shrink-0">
                              {new Date(s.createdAt).toLocaleString(locale, {
                                month: "short",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <Button
                              onClick={() => handleRollback(s.id)}
                              type="button"
                              variant="ghost"
                              disabled={rollingBack === s.id}
                              aria-label={t("Rollback this change")}
                              className="h-auto shrink-0 items-center gap-0.5 rounded bg-quill-surface px-1.5 py-0.5 text-quill-muted hover:bg-quill-border hover:text-quill-text disabled:opacity-50"
                            >
                              <ArrowUturnLeftIcon className="h-3 w-3" />
                              {rollingBack === s.id ? "…" : t("Undo")}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <MobileTabBar />
      </div>

      {/* ── Modals ───────────────────────────────────────────────────────────── */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" onClick={closeModal}>
          <div
            className="w-full max-w-md rounded-xl border border-quill-border bg-quill-bg p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {modal.type === "new-doc" && (
              <>
                <h2 className="text-sm font-semibold mb-4">{t("New Document")}</h2>
                <label className="block text-xs text-quill-muted mb-1">{t("Title")}</label>
                <Input
                  autoFocus
                  value={modalTitle}
                  onChange={(e) => setModalTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) handleCreateDoc();
                  }}
                  className="mb-3 w-full rounded-lg border-quill-border bg-quill-surface px-3 py-2 text-sm"
                  placeholder={t("Document title")}
                />
                <label className="block text-xs text-quill-muted mb-1">{t("Initial content (optional)")}</label>
                <Textarea
                  value={modalText}
                  onChange={(e) => setModalText(e.target.value)}
                  rows={4}
                  className="w-full resize-none rounded-lg border-quill-border bg-quill-surface px-3 py-2 text-sm"
                  placeholder={t("Start writing…")}
                />
                <div className="flex justify-end gap-2 mt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeModal}
                    className="h-auto rounded-lg px-4 py-2 text-sm text-quill-muted hover:bg-transparent hover:text-quill-text"
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    onClick={handleCreateDoc}
                    type="button"
                    disabled={modalLoading || !modalTitle.trim()}
                    className="h-auto rounded-lg bg-quill-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {modalLoading ? t("Creating…") : t("Create")}
                  </Button>
                </div>
              </>
            )}

            {modal.type === "edit-doc" && (
              <>
                <h2 className="text-sm font-semibold mb-1">{t("Edit Document")}</h2>
                <p className="text-xs text-quill-muted mb-4 truncate">{modal.fileName}</p>
                {modalLoading && !modalText ? (
                  <p className="text-sm text-quill-muted py-6 text-center">{t("Loading content…")}</p>
                ) : (
                  <Textarea
                    autoFocus
                    value={modalText}
                    onChange={(e) => setModalText(e.target.value)}
                    rows={10}
                    className="w-full resize-none rounded-lg border-quill-border bg-quill-surface px-3 py-2 font-mono text-sm"
                    placeholder={t("Document content…")}
                  />
                )}
                <div className="flex justify-end gap-2 mt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeModal}
                    className="h-auto rounded-lg px-4 py-2 text-sm text-quill-muted hover:bg-transparent hover:text-quill-text"
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    onClick={() => handleSaveEditDoc(modal.fileId, modal.revisionId)}
                    type="button"
                    disabled={modalLoading}
                    className="h-auto rounded-lg bg-quill-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {modalLoading ? t("Saving…") : t("Save")}
                  </Button>
                </div>
              </>
            )}

            {modal.type === "new-folder" && (
              <>
                <h2 className="text-sm font-semibold mb-4">{t("New Folder")}</h2>
                <label className="block text-xs text-quill-muted mb-1">{t("Folder name")}</label>
                <Input
                  autoFocus
                  value={modalTitle}
                  onChange={(e) => setModalTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateFolder();
                  }}
                  className="w-full rounded-lg border-quill-border bg-quill-surface px-3 py-2 text-sm"
                  placeholder={t("Folder name")}
                />
                <div className="flex justify-end gap-2 mt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeModal}
                    className="h-auto rounded-lg px-4 py-2 text-sm text-quill-muted hover:bg-transparent hover:text-quill-text"
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    onClick={handleCreateFolder}
                    type="button"
                    disabled={modalLoading || !modalTitle.trim()}
                    className="h-auto rounded-lg bg-quill-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {modalLoading ? t("Creating…") : t("Create")}
                  </Button>
                </div>
              </>
            )}

            {modal.type === "rename" && (
              <>
                <h2 className="text-sm font-semibold mb-4">{t("Rename")}</h2>
                <label className="block text-xs text-quill-muted mb-1">{t("New name")}</label>
                <Input
                  autoFocus
                  value={modalTitle}
                  onChange={(e) => setModalTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRenameFile(modal.fileId, modalTitle);
                  }}
                  className="w-full rounded-lg border-quill-border bg-quill-surface px-3 py-2 text-sm"
                  placeholder={t("New name")}
                />
                <div className="flex justify-end gap-2 mt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeModal}
                    className="h-auto rounded-lg px-4 py-2 text-sm text-quill-muted hover:bg-transparent hover:text-quill-text"
                  >
                    {t("Cancel")}
                  </Button>
                  <Button
                    onClick={() => handleRenameFile(modal.fileId, modalTitle)}
                    type="button"
                    disabled={modalLoading || !modalTitle.trim()}
                    className="h-auto rounded-lg bg-quill-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {modalLoading ? t("Renaming…") : t("Rename")}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 max-md:bottom-24 right-4 z-50 rounded-lg bg-quill-surface border border-quill-border px-4 py-2 text-sm shadow-lg max-w-sm">
          {toast}
        </div>
      )}
    </div>
  );
}
