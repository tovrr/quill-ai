"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSystemText, useT } from "@/components/LocaleProvider";

type SelectedRepo = {
  repoId: string;
  repoFullName: string;
  defaultBranch: string | null;
};

type Stage = "loading" | "no-connection" | "no-repos" | "form" | "publishing" | "success" | "error";

interface GithubPublishDialogProps {
  open: boolean;
  onClose: () => void;
  files: Record<string, string>;
  /** The conversation whose images the files may show. */
  chatId?: string;
  defaultTitle: string;
}

/**
 * Publish-to-GitHub dialog (Track C.3 PR 4/4, ROADMAP.md -- final piece).
 *
 * Lets the user pick one of their already-selected repos (Settings ->
 * GitHub App, PR 2/#39) and open the Canvas artifact's files as a PR
 * against it. Always creates a new branch + PR -- there is no "push
 * directly" option in this UI, matching the backend's own hard guarantee
 * (publishFilesAsPullRequest in github-app.ts never touches the default
 * branch ref).
 */
export function GithubPublishDialog({ open, onClose, files, chatId, defaultTitle }: GithubPublishDialogProps) {
  const t = useT();
  const systemText = useSystemText();
  const fileCount = Object.keys(files).length;
  const [stage, setStage] = useState<Stage>("loading");
  const [repos, setRepos] = useState<SelectedRepo[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string>("");
  const [title, setTitle] = useState(defaultTitle);
  const [error, setError] = useState<string | null>(null);
  const [prUrl, setPrUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the form each time the dialog opens, then checks the GitHub connection
    setStage("loading");
    setError(null);
    setPrUrl(null);
    setTitle(defaultTitle);

    async function load() {
      try {
        const statusRes = await fetch("/api/github/status");
        const statusData = await statusRes.json();
        if (cancelled) return;
        if (!statusData.configured || !statusData.connected) {
          setStage("no-connection");
          return;
        }

        const reposRes = await fetch("/api/github/repos");
        const reposData = await reposRes.json();
        if (cancelled) return;

        const selected = (reposData.repos ?? []).filter((r: { selected: boolean }) => r.selected);
        if (selected.length === 0) {
          setStage("no-repos");
          return;
        }

        setRepos(
          selected.map((r: { id: number; fullName: string; defaultBranch: string }) => ({
            repoId: String(r.id),
            repoFullName: r.fullName,
            defaultBranch: r.defaultBranch,
          })),
        );
        setSelectedRepoId(String(selected[0].id));
        setStage("form");
      } catch {
        if (!cancelled) {
          setError("Failed to load GitHub connection");
          setStage("error");
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [open, defaultTitle]);

  async function handlePublish() {
    if (!selectedRepoId || !title.trim()) return;
    setStage("publishing");
    setError(null);

    try {
      const res = await fetch("/api/github/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoId: selectedRepoId, files, chatId, title: title.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? `Publish failed (${res.status})`);
      }
      setPrUrl(data.prUrl);
      setStage("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish");
      setStage("error");
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Publish to GitHub")}</DialogTitle>
          <DialogDescription>
            {t("Opens a new branch and pull request in a repo you've connected. Nirlo never pushes directly to a default branch.")}
          </DialogDescription>
        </DialogHeader>

        {stage === "loading" && <p className="text-sm text-quill-muted py-4">{t("Loading GitHub connection…")}</p>}

        {stage === "no-connection" && (
          <div className="py-4 space-y-3">
            <p className="text-sm text-quill-muted">
              {t("Connect GitHub first from Settings before publishing.")}
            </p>
            <Button asChild variant="outline" size="sm">
              <a href="/settings">{t("Open Settings")}</a>
            </Button>
          </div>
        )}

        {stage === "no-repos" && (
          <div className="py-4 space-y-3">
            <p className="text-sm text-quill-muted">
              {t("No repos selected yet. Select at least one repo in Settings before publishing.")}
            </p>
            <Button asChild variant="outline" size="sm">
              <a href="/settings">{t("Open Settings")}</a>
            </Button>
          </div>
        )}

        {(stage === "form" || stage === "publishing") && (
          <div className="py-2 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-quill-muted">{t("Repository")}</label>
              <Select value={selectedRepoId} onValueChange={setSelectedRepoId} disabled={stage === "publishing"}>
                <SelectTrigger className="w-full h-9 rounded-lg border-quill-border bg-quill-surface text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {repos.map((r) => (
                    <SelectItem key={r.repoId} value={r.repoId}>
                      {r.repoFullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-quill-muted">{t("PR title")}</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={stage === "publishing"} />
            </div>
            <p className="text-xs text-quill-muted">
              {t(
                fileCount === 1
                  ? "{n} file will be committed to a new branch."
                  : "{n} files will be committed to a new branch.",
                { n: fileCount },
              )}
            </p>
          </div>
        )}

        {stage === "success" && prUrl && (
          <div className="py-4 space-y-3">
            <p className="text-sm text-quill-green">{t("Pull request opened successfully.")}</p>
            <Button asChild variant="outline" size="sm">
              <a href={prUrl} target="_blank" rel="noopener noreferrer">
                {t("View PR on GitHub")}
              </a>
            </Button>
          </div>
        )}

        {stage === "error" && <p className="text-sm text-quill-accent-2 py-4">{error ? systemText(error, "Failed to publish") : t("Something went wrong.")}</p>}

        <DialogFooter>
          {stage === "form" && (
            <>
              <Button variant="ghost" onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button onClick={handlePublish} disabled={!selectedRepoId || !title.trim()}>
                {t("Publish")}
              </Button>
            </>
          )}
          {stage === "publishing" && (
            <Button disabled>
              {t("Publishing…")}
            </Button>
          )}
          {(stage === "success" || stage === "error" || stage === "no-connection" || stage === "no-repos") && (
            <Button variant="outline" onClick={onClose}>
              {t("Close")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
