"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, ArrowPathIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { useSystemText, useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

const GITHUB_PULL_HANDOFF_PREFIX = "quill_github_pull_handoff_v1:";

type GithubRepo = {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  selected: boolean;
};

type LoadState = "idle" | "loading" | "ready" | "error";

/** `text` is the error as it came, in English; `fallback` is shown in its place when it has no translation. */
type RepoError = { text: string; fallback: Message };

const repoError = (err: unknown, fallback: Message): RepoError => ({
  text: err instanceof Error ? err.message : fallback,
  fallback,
});

/**
 * GitHub repo picker (Track C.3 PR 2, ROADMAP.md).
 *
 * Fetches the list of repos the user's GitHub App installation can access
 * (via /api/github/repos) and lets them mark which ones they want surfaced
 * elsewhere in Quill (Canvas publish target picker, pull/clone source --
 * PRs 3 and 4). This component only handles selection bookkeeping; it does
 * not grant repo access itself -- that's controlled entirely by which repos
 * the user picked when installing the GitHub App on github.com.
 */
export function GithubRepoPicker() {
  const router = useRouter();
  const [state, setState] = useState<LoadState>("idle");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [connected, setConnected] = useState(false);
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [error, setError] = useState<RepoError | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [pullingId, setPullingId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setState("loading");
      try {
        const statusRes = await fetch("/api/github/status");
        const statusData = await statusRes.json();
        if (!statusRes.ok) throw new Error(statusData.error);
        if (cancelled) return;

        setConfigured(Boolean(statusData.configured));
        setConnected(Boolean(statusData.connected));

        if (!statusData.configured || !statusData.connected) {
          setState("ready");
          return;
        }

        const reposRes = await fetch("/api/github/repos");
        if (!reposRes.ok) {
          const data = await reposRes.json().catch(() => ({}));
          throw new Error(data.error ?? `Failed to load repos (${reposRes.status})`);
        }
        const reposData = await reposRes.json();
        if (cancelled) return;
        setRepos(reposData.repos ?? []);
        setState("ready");
      } catch (err) {
        if (cancelled) return;
        setError(repoError(err, "Failed to load GitHub repos"));
        setState("error");
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggleRepo(repo: GithubRepo) {
    setPendingId(repo.id);
    setError(null);
    try {
      if (repo.selected) {
        const res = await fetch(`/api/github/repos/${repo.id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to remove selection");
      } else {
        const res = await fetch("/api/github/repos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repoId: repo.id,
            repoFullName: repo.fullName,
            defaultBranch: repo.defaultBranch,
          }),
        });
        if (!res.ok) throw new Error("Failed to save selection");
      }
      setRepos((prev) => prev.map((r) => (r.id === repo.id ? { ...r, selected: !r.selected } : r)));
    } catch (err) {
      setError(repoError(err, "Failed to update repo selection"));
    } finally {
      setPendingId(null);
    }
  }

  async function pullToCanvas(repo: GithubRepo) {
    setPullingId(repo.id);
    setError(null);
    try {
      const res = await fetch("/api/github/pull", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoId: String(repo.id) }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? `Failed to pull repo (${res.status})`);
      }

      const handoffId = crypto.randomUUID();
      sessionStorage.setItem(`${GITHUB_PULL_HANDOFF_PREFIX}${handoffId}`, JSON.stringify(data.artifact));
      router.push(`/agent?ghp=${handoffId}`);
    } catch (err) {
      setError(repoError(err, "Failed to pull repo into Canvas"));
      setPullingId(null);
    }
  }

  return (
    <GithubRepoView
      state={state}
      configured={configured}
      connected={connected}
      repos={repos}
      error={error}
      pendingId={pendingId}
      pullingId={pullingId}
      onToggle={toggleRepo}
      onPull={pullToCanvas}
    />
  );
}

export function GithubRepoView({
  state,
  configured,
  connected,
  repos,
  error,
  pendingId,
  pullingId,
  onToggle,
  onPull,
}: {
  state: LoadState;
  configured: boolean | null;
  connected: boolean;
  repos: GithubRepo[];
  error: RepoError | null;
  pendingId: number | null;
  pullingId: number | null;
  onToggle: (repo: GithubRepo) => void;
  onPull: (repo: GithubRepo) => void;
}) {
  const t = useT();
  const systemText = useSystemText();
  const errorLine = error && (
    <p role="alert" className="text-xs text-quill-accent-2">
      {systemText(error.text, error.fallback)}
    </p>
  );

  if (state === "loading" || state === "idle") {
    return (
      <div className="flex items-center gap-2 text-xs text-quill-muted">
        <ArrowPathIcon className="h-3.5 w-3.5 animate-spin-slow" aria-hidden="true" />
        {t("Loading GitHub connection…")}
      </div>
    );
  }

  if (state === "error") {
    return errorLine;
  }

  if (configured === false) {
    return <p className="text-xs text-quill-muted">{t("GitHub integration is not configured on this deployment yet.")}</p>;
  }

  if (!connected) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-xs text-quill-muted">{t("Connect GitHub to publish generated code and pull existing repos.")}</p>
        <Button asChild variant="outline" size="sm">
          <a href="/api/github/auth">{t("Connect GitHub")}</a>
        </Button>
      </div>
    );
  }

  if (repos.length === 0) {
    return (
      <p className="text-xs text-quill-muted">
        {t("No repos found for this installation. Manage repo access from GitHub's installation settings.")}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {errorLine}
      {repos.map((repo) => (
        <div
          key={repo.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-quill-border bg-quill-surface px-3 py-2"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{repo.fullName}</p>
            <p className="text-xs text-quill-muted">
              {repo.private ? t("Private") : t("Public")} · {repo.defaultBranch}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {repo.selected && (
              <Button
                variant="outline"
                size="sm"
                disabled={pullingId === repo.id}
                onClick={() => onPull(repo)}
              >
                {pullingId === repo.id ? (
                  <ArrowPathIcon className="h-3.5 w-3.5 animate-spin-slow" aria-hidden="true" />
                ) : (
                  <ArrowDownTrayIcon className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t("Pull to Canvas")}
              </Button>
            )}
            <Button
              variant={repo.selected ? "secondary" : "outline"}
              size="sm"
              disabled={pendingId === repo.id}
              onClick={() => onToggle(repo)}
            >
              {repo.selected ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("Selected")}
                </>
              ) : (
                t("Select")
              )}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
