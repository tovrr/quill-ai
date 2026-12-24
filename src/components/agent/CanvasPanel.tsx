"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  CodeBracketIcon,
  DocumentTextIcon,
  CloudArrowUpIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  analyzeArtifactQuality,
  analyzeBundleReadiness,
  parseBuilderArtifact,
  type FileBundleArtifact,
} from "@/lib/builder/artifacts";
import { isCanvasRenderableContent, isHTMLContent } from "@/components/agent/canvas-utils";
import { withPreviewBaseline } from "@/lib/builder/page-styles";
import { embedPageImages } from "@/lib/builder/page-images-client";
import { MarkdownTableView } from "@/components/agent/MarkdownTableView";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { parseMarkdownTable } from "@/lib/ai/markdown-table";
import { exportArtifactAsZip, flattenArtifactFiles } from "@/lib/export/client";
import { GithubPublishDialog } from "@/components/agent/GithubPublishDialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useSystemText, useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractHTML(content: string): string {
  const trimmed = content.trim();

  const fullFenceMatch = trimmed.match(/^```(?:html)?\n([\s\S]*?)```\s*$/i);
  if (fullFenceMatch) return fullFenceMatch[1].trim();

  const htmlFenceMatch = trimmed.match(/```html\n([\s\S]*?)```/i);
  if (htmlFenceMatch) return htmlFenceMatch[1].trim();

  const htmlDocumentMatch = trimmed.match(/<!doctype html[\s\S]*?<\/html>/i);
  if (htmlDocumentMatch) return htmlDocumentMatch[0].trim();

  const htmlBlockMatch = trimmed.match(/<html[\s\S]*?<\/html>/i);
  if (htmlBlockMatch) return htmlBlockMatch[0].trim();

  return trimmed;
}

function renderInlineCanvas(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold text-quill-code-preview-text">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-quill-code-preview-bg text-quill-code-preview-accent text-[12px] font-mono border border-quill-code-preview-border"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function MarkdownDocument({ text }: { text: string }) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      elements.push(
        <div key={i} className="my-4 rounded-xl overflow-hidden border border-quill-code-preview-soft-border">
          {lang && (
            <div className="px-3 py-1.5 bg-quill-code-preview-soft-bg-2 border-b border-quill-code-preview-soft-border text-[10px] text-quill-accent font-mono uppercase tracking-wide">
              {lang}
            </div>
          )}
          <pre className="p-4 bg-quill-code-preview-soft-bg overflow-x-auto text-[12px] font-mono text-quill-code-preview-darker leading-relaxed">
            <code>{codeLines.join("\n")}</code>
          </pre>
        </div>,
      );
      i++;
      continue;
    }

    const table = parseMarkdownTable(lines, i);
    if (table) {
      elements.push(<MarkdownTableView key={i} table={table} renderCell={renderInlineCanvas} tone="document" />);
      i = table.end;
      continue;
    }

    if (line.startsWith("# ")) {
      elements.push(
        <h1 key={i} className="text-2xl font-bold text-quill-code-preview-text mt-6 mb-2 leading-tight">
          {renderInlineCanvas(line.slice(2))}
        </h1>,
      );
    } else if (line.startsWith("## ")) {
      elements.push(
        <h2 key={i} className="text-lg font-bold text-quill-code-preview-text mt-5 mb-1.5">
          {renderInlineCanvas(line.slice(3))}
        </h2>,
      );
    } else if (line.startsWith("### ")) {
      elements.push(
        <h3 key={i} className="text-base font-semibold text-quill-code-preview-text-2 mt-4 mb-1">
          {renderInlineCanvas(line.slice(4))}
        </h3>,
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      elements.push(
        <div key={i} className="flex gap-2.5 pl-2 py-0.5">
          <span className="text-quill-accent mt-1 shrink-0 text-xs">●</span>
          <span className="text-quill-code-preview-darker text-sm leading-relaxed">{renderInlineCanvas(line.slice(2))}</span>
        </div>,
      );
    } else if (/^\d+\. /.test(line)) {
      const match = line.match(/^(\d+)\. (.*)/);
      if (match) {
        elements.push(
          <div key={i} className="flex gap-2.5 pl-2 py-0.5">
            <span className="text-quill-accent shrink-0 tabular-nums text-sm font-medium">{match[1]}.</span>
            <span className="text-quill-code-preview-darker text-sm leading-relaxed">{renderInlineCanvas(match[2])}</span>
          </div>,
        );
      }
    } else if (line.startsWith("> ")) {
      elements.push(
        <blockquote key={i} className="pl-4 border-l-4 border-quill-accent text-quill-code-preview-muted italic my-2 py-1">
          {renderInlineCanvas(line.slice(2))}
        </blockquote>,
      );
    } else if (line === "" || line === "---") {
      elements.push(<div key={i} className="h-3" />);
    } else {
      elements.push(
        <p key={i} className="text-quill-code-preview-darker text-sm leading-relaxed">
          {renderInlineCanvas(line)}
        </p>,
      );
    }

    i++;
  }

  return <div className="space-y-1">{elements}</div>;
}

// ---------------------------------------------------------------------------
// Main CanvasPanel
// ---------------------------------------------------------------------------

interface CanvasPanelProps {
  content: string;
  /** The conversation whose images the page may show. */
  chatId?: string;
  onClose: () => void;
  /** Wide screens only: below `lg` the Canvas already takes the whole width. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  isWorking?: boolean;
}

type Tab = "preview" | "code";

type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; html: string }
  | { status: "error"; message: string }
  | { status: "auth-required"; message: string };

type PreviewAction =
  | { type: "loading" }
  | { type: "success"; html: string }
  | { type: "error"; message: string }
  | { type: "auth-required"; message: string };

function previewReducer(_state: PreviewState, action: PreviewAction): PreviewState {
  switch (action.type) {
    case "loading":
      return { status: "loading" };
    case "success":
      return { status: "success", html: action.html };
    case "error":
      return { status: "error", message: action.message };
    case "auth-required":
      return { status: "auth-required", message: action.message };
  }
}

function createReactPreviewCacheKey(files: Record<string, string>, entry?: string): string {
  const normalizedFiles = Object.keys(files)
    .sort()
    .map((path) => `${path}\n${files[path]}`)
    .join("\n---\n");

  return `${entry ?? ""}\n===\n${normalizedFiles}`;
}

function FileBundlePreview({
  files,
  entry,
  type,
}: {
  files: Record<string, string>;
  entry?: string;
  type: "react-app" | "nextjs-bundle";
}) {
  const t = useT();
  const paths = Object.keys(files).sort();
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const defaultPath = entry && files[entry] ? entry : (paths[0] ?? null);
  const filteredPaths = paths.filter((path) => path.toLowerCase().includes(query.trim().toLowerCase()));
  const activePath = selectedPath && files[selectedPath] ? selectedPath : (filteredPaths[0] ?? defaultPath);
  const activeCode = activePath ? files[activePath] : "";
  const activeLineCount = activeCode ? activeCode.split("\n").length : 0;

  return (
    <div className="h-full grid grid-cols-1 md:grid-cols-[260px_1fr] bg-quill-surface-2">
      <div className="border-b border-quill-border md:border-b-0 md:border-r overflow-auto max-h-52 md:max-h-none">
        <div className="sticky top-0 z-10 border-b border-quill-border bg-quill-surface-2/95 px-3 py-3 backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-quill-code-preview-muted-3">
                {type === "react-app" ? t("React app files") : t("Next.js bundle files")}
              </div>
              <div className="mt-1 text-[11px] text-quill-muted">{t("{n} files ready to inspect", { n: paths.length })}</div>
            </div>
            {entry && (
              <span className="rounded-full border border-quill-border bg-quill-surface px-2 py-1 text-[10px] text-quill-muted">
                {t("entry")}
              </span>
            )}
          </div>
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search files")}
            className="mt-3 w-full rounded-xl border border-quill-border bg-quill-surface-2 px-3 py-2 text-[12px] text-quill-text outline-none placeholder:text-quill-muted pointer-coarse:text-base"
          />
        </div>
        <div className="p-2 space-y-1">
          {(filteredPaths.length > 0 ? filteredPaths : paths).map((path) => (
            <Button
              key={path}
              type="button"
              variant="ghost"
              onClick={() => setSelectedPath(path)}
              aria-label={t("Open file {path}", { path })}
              className={`h-auto w-full justify-start rounded-xl px-2.5 py-2 text-[12px] font-mono truncate ${
                path === activePath
                  ? "bg-quill-border text-quill-text ring-1 ring-inset ring-quill-glow-22"
                  : "text-quill-code-preview-muted-2 hover:bg-quill-surface-2"
              }`}
            >
              {path}
            </Button>
          ))}
          {filteredPaths.length === 0 && query.trim().length > 0 && (
            <div className="rounded-xl border border-dashed border-quill-border px-3 py-4 text-center text-[11px] text-quill-muted">
              {t('No files match "{query}".', { query })}
            </div>
          )}
        </div>
      </div>
      <div className="overflow-auto min-h-0">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-quill-border bg-quill-surface-2/95 px-4 py-2.5 backdrop-blur">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-quill-text">{activePath ?? t("No file selected")}</div>
            <div className="mt-0.5 text-[11px] text-quill-muted">{t("{n} lines", { n: activeLineCount })}</div>
          </div>
          {activePath === entry && (
            <span className="rounded-full border border-quill-glow-green-20 bg-quill-glow-green-08 px-2.5 py-1 text-[10px] font-medium text-quill-green">
              {t("Entry point")}
            </span>
          )}
        </div>
        <pre className="p-5 text-[12px] font-mono text-quill-muted leading-relaxed whitespace-pre-wrap break-all">
          {activeCode}
        </pre>
      </div>
    </div>
  );
}

function createNextJsSetupScript(files: Record<string, string>): string {
  const escaped = JSON.stringify(files, null, 2).replace(/<\//g, "<\\/");

  return [
    '$ErrorActionPreference = "Stop"',
    '$Target = if ($args.Length -gt 0) { $args[0] } else { "./quill-nextjs-app" }',
    "New-Item -ItemType Directory -Path $Target -Force | Out-Null",
    "$json = @'",
    escaped,
    "'@",
    "$files = $json | ConvertFrom-Json -AsHashtable",
    "foreach ($path in $files.Keys) {",
    "  $fullPath = Join-Path $Target $path",
    "  $dir = Split-Path $fullPath -Parent",
    "  if ($dir) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
    "  Set-Content -Path $fullPath -Value $files[$path] -Encoding UTF8",
    "}",
    'Write-Host "Next.js bundle files written to $Target"',
    "Push-Location $Target",
    "try {",
    "  npm install",
    "  npm run build",
    '  Write-Host "Bundle validated. Run: npm run dev"',
    "} finally {",
    "  Pop-Location",
    "}",
  ].join("\n");
}

function applyMobilePreviewGuardrails(html: string): string {
  if (!html.trim()) return html;

  const guardrails = `<style id="quill-mobile-guardrails">
@media (max-width: 768px) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
  html, body { overflow-x: hidden !important; }
  img, canvas, video { max-width: 100% !important; height: auto !important; }
  /* No height:auto on svg: an inline SVG without width/height would grow to the full width. */
  svg { max-width: 100% !important; }
}
</style>`;

  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${guardrails}</head>`);
  }

  return `${guardrails}${html}`;
}

export function CanvasPanel({
  content,
  chatId,
  onClose,
  expanded = false,
  onToggleExpanded,
  isWorking = false,
}: CanvasPanelProps) {
  const t = useT();
  const systemText = useSystemText();
  const [preferredTab, setPreferredTab] = useState<Tab>("preview");
  const [copied, setCopied] = useState(false);
  const [preview, dispatchPreview] = useReducer(previewReducer, { status: "idle" });
  const streamContainerRef = useRef<HTMLDivElement>(null);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [livePreview, setLivePreview] = useState<{
    status: "idle" | "booting" | "ready" | "error";
    url?: string;
    error?: string;
  }>({ status: "idle" });
  const previewHtmlRef = useRef<string | null>(null);
  const previewCacheRef = useRef<Map<string, string>>(new Map());
  const previewDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // When the content changes and resolves to a react-app artifact, POST the
  // files to /api/preview and run the returned HTML in the isolated PreviewFrame.
  useEffect(() => {
    const localArtifact = parseBuilderArtifact(content);
    const bundle = localArtifact && localArtifact.type === "react-app" ? localArtifact : null;

    if (!bundle) return;

    let cancelled = false;
    const cacheKey = createReactPreviewCacheKey(bundle.payload.files, bundle.payload.entry);
    const cachedHtml = previewCacheRef.current.get(cacheKey);

    if (cachedHtml) {
      previewHtmlRef.current = cachedHtml;
      dispatchPreview({ type: "success", html: cachedHtml });
      return;
    }

    dispatchPreview({ type: "loading" });
    if (previewDebounceRef.current) {
      clearTimeout(previewDebounceRef.current);
      previewDebounceRef.current = null;
    }

    previewDebounceRef.current = setTimeout(() => {
      fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          files: bundle.payload.files,
          entry: bundle.payload.entry,
        }),
      })
        .then(async (r) => {
          if (!r.ok) {
            const data = (await r.json().catch(() => null)) as { error?: string } | null;
            const error = new Error(data?.error ?? "Preview generation failed") as Error & { status?: number };
            error.status = r.status;
            throw error;
          }
          return r.text();
        })
        .then((html) => {
          if (cancelled) return;

          previewCacheRef.current.set(cacheKey, html);
          previewHtmlRef.current = html;
          dispatchPreview({ type: "success", html });
        })
        .catch((error: unknown) => {
          if (cancelled) return;

          const message = error instanceof Error ? error.message : "Preview unavailable right now.";
          const status =
            typeof error === "object" &&
            error !== null &&
            "status" in error &&
            typeof (error as { status?: number }).status === "number"
              ? (error as { status: number }).status
              : null;

          if (status === 401) {
            dispatchPreview({ type: "auth-required", message });
            setPreferredTab("preview");
            return;
          }

          if (previewHtmlRef.current) {
            dispatchPreview({ type: "success", html: previewHtmlRef.current });
            return;
          }

          dispatchPreview({ type: "error", message });
        });
    }, 250);

    return () => {
      cancelled = true;
      if (previewDebounceRef.current) {
        clearTimeout(previewDebounceRef.current);
        previewDebounceRef.current = null;
      }
    };
  }, [content]);

  const artifact = parseBuilderArtifact(content);
  const hasArtifactEnvelope = /<quill-artifact>/i.test(content) || /```json\n[\s\S]*artifactVersion/i.test(content);
  const artifactParseFailed = !isWorking && hasArtifactEnvelope && !artifact;
  const isArtifact = Boolean(artifact);
  const artifactType = artifact?.type ?? (isHTMLContent(content) ? "page" : "document");

  const isHTML = artifactType === "page";
  const htmlSrc = isArtifact
    ? artifact?.type === "page"
      ? artifact.payload.html
      : ""
    : isHTML
      ? extractHTML(content)
      : "";
  const htmlPreviewSrc = isHTML ? applyMobilePreviewGuardrails(withPreviewBaseline(htmlSrc)) : "";

  const markdownSrc = isArtifact
    ? artifact?.type === "document"
      ? artifact.payload.markdown
      : ""
    : !isHTML
      ? content
      : "";

  const fileBundle: FileBundleArtifact | null =
    artifact && (artifact.type === "react-app" || artifact.type === "nextjs-bundle") ? artifact : null;
  const artifactQuality = artifact ? analyzeArtifactQuality(artifact) : null;
  const bundleReadiness = fileBundle
    ? analyzeBundleReadiness(fileBundle.type, fileBundle.payload.files, fileBundle.payload.entry)
    : null;
  const isReactApp = fileBundle?.type === "react-app";
  const previewLoading = isReactApp && preview.status === "loading";
  const hasPreview = isHTML || fileBundle?.type === "react-app";
  const effectiveTab: Tab = isWorking || !hasPreview ? "code" : preferredTab;
  const showRawStream = isWorking && !isHTML && !fileBundle;

  useEffect(() => {
    if (!isWorking || effectiveTab !== "code") return;
    const el = streamContainerRef.current;
    if (!el) return;

    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [content, isWorking, effectiveTab]);

  const copyText = isArtifact ? JSON.stringify({ artifactVersion: 1, artifact }, null, 2) : isHTML ? htmlSrc : content;

  const downloadText = isArtifact
    ? JSON.stringify({ artifactVersion: 1, artifact }, null, 2)
    : isHTML
      ? htmlSrc
      : content;

  const downloadMime = isArtifact ? "application/json" : isHTML ? "text/html" : "text/markdown";
  const downloadExt = isArtifact ? "json" : isHTML ? "html" : "md";
  const qualityTone: { label: Message; className: string } | null = artifactQuality
    ? artifactQuality.score >= 80
      ? { label: "Ready", className: "text-quill-green" }
      : artifactQuality.score >= 60
        ? { label: "Needs review", className: "text-quill-code-preview-warning" }
        : { label: "Needs work", className: "text-quill-accent-2" }
    : null;

  const handleCopy = () => {
    navigator.clipboard.writeText(copyText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleDownload = async () => {
    const blob = new Blob([await embedPageImages(downloadText, chatId)], { type: downloadMime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quill-${artifactType}.${downloadExt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLivePreview = async () => {
    if (!fileBundle || fileBundle.type !== "nextjs-bundle") return;
    if (livePreview.status === "booting") return;
    setLivePreview({ status: "booting" });
    try {
      const response = await fetch("/api/sandbox/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          artifactType: "nextjs-bundle",
          files: fileBundle.payload.files,
          chatId,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        previewUrl?: string;
        error?: string;
      } | null;
      if (!response.ok || !data?.previewUrl) {
        setLivePreview({ status: "error", error: data?.error ?? "Preview sandbox failed." });
        return;
      }
      setLivePreview({ status: "ready", url: data.previewUrl });
    } catch (err) {
      setLivePreview({
        status: "error",
        error: err instanceof Error ? err.message : "Preview sandbox request failed.",
      });
    }
  };

  const handleDownloadSetupScript = async () => {
    if (!fileBundle || fileBundle.type !== "nextjs-bundle") return;
    const script = await embedPageImages(createNextJsSetupScript(fileBundle.payload.files), chatId);
    const blob = new Blob([script], { type: "text/x-powershell" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "quill-nextjs-setup.ps1";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAsZip = async () => {
    if (!artifact) return;

    const files = flattenArtifactFiles(artifact.payload);
    if (Object.keys(files).length === 0) return;

    try {
      await exportArtifactAsZip({
        artifactType: artifact.type,
        artifactTitle: artifact.title ?? "artifact",
        chatId,
        files,
        onProgress: (status) => console.log("[export]", status),
        onError: (error) => {
          console.error("[export] Error:", error);
          alert(t("Export failed: {error}", { error: String(error) }));
        },
      });
    } catch (error) {
      console.error("[export] Export failed:", error);
    }
  };

  const handleOpenInTab = async () => {
    // Opened first: a browser blocks a tab that opens after a wait.
    const tab = window.open("", "_blank");
    const blob = new Blob([await embedPageImages(htmlSrc, chatId)], { type: "text/html" });
    if (tab) tab.location.href = URL.createObjectURL(blob);
  };

  const dark = isHTML || artifactType === "react-app" || artifactType === "nextjs-bundle";

  return (
    <TooltipProvider delayDuration={500}>
      <div
        className="flex flex-col h-full w-full"
        style={{
          borderLeft: "1px solid var(--color-quill-border)",
          background: dark ? "var(--color-quill-bg)" : "var(--color-quill-code-preview-soft-bg)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-y-1 px-4 py-2.5 shrink-0 max-md:py-1.5 md:flex-wrap"
          style={{
            borderBottom: `1px solid ${dark ? "var(--color-quill-border)" : "var(--color-quill-code-preview-soft-border)"}`,
            background: dark ? "var(--color-quill-surface-2)" : "var(--color-quill-code-preview-soft-bg-2)",
          }}
        >
          {/* Left: icon + title + tabs */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`truncate text-sm font-semibold ${dark ? "text-quill-text" : "text-quill-code-preview-text"}`}>
                {artifact?.title?.trim() || t("Canvas")}
              </span>
              {isWorking && <span className="text-[11px] text-quill-code-preview-warning">{t("Generating...")}</span>}
              {qualityTone && qualityTone.label !== "Ready" && (
                <span className={`hidden whitespace-nowrap text-[11px] 2xl:inline ${qualityTone.className}`}>{t(qualityTone.label)}</span>
              )}
            </div>

            {/* Preview / Code tabs: on a phone, in the bar below */}
            {(isHTML || fileBundle?.type === "react-app") && content && (
              <Tabs
                value={effectiveTab}
                onValueChange={(value) => setPreferredTab(value as Tab)}
                className="hidden md:block"
              >
                <TabsList className="h-auto rounded-lg border border-quill-border bg-quill-surface p-0.5">
                  {(isHTML || fileBundle?.type === "react-app") && (
                    <TabsTrigger value="preview" className="px-2.5 py-1 text-[11px]">
                      {t("Preview")}
                    </TabsTrigger>
                  )}
                  <TabsTrigger value="code" className="px-2.5 py-1 text-[11px]">
                    {t("Code")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </div>

          {/* Right: actions */}
          <div className="ml-auto flex items-center gap-px md:gap-0.5">
            {/* Open in new tab — HTML only */}
            {isHTML && content && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={handleOpenInTab}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("Open preview in new tab")}
                    className="h-7 w-7 rounded-lg text-quill-muted hover:text-quill-text hover:bg-quill-border"
                  >
                    <ArrowTopRightOnSquareIcon className="h-3.25 w-3.25" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t("Open in new tab")}</TooltipContent>
              </Tooltip>
            )}

            {/* Copy */}
            <Button
              onClick={handleCopy}
              type="button"
              variant="ghost"
              disabled={!content}
              aria-label={t("Copy source")}
              className={`hidden md:flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-all disabled:opacity-40 ${
                dark
                  ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                  : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-accent"
              }`}
            >
              {copied ? (
                <CheckIcon className="h-3 w-3" aria-hidden="true" />
              ) : (
                <DocumentTextIcon className="h-3 w-3" aria-hidden="true" />
              )}
              {copied ? t("Copied") : t("Copy")}
            </Button>

            {/* Download */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onClick={handleDownload}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!content}
                  aria-label={t("Download .{ext}", { ext: downloadExt })}
                  className={`hidden h-7 w-7 rounded-lg transition-all disabled:opacity-40 md:inline-flex ${
                    dark
                      ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                      : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-accent"
                  }`}
                >
                  <ArrowDownTrayIcon className="h-3.25 w-3.25" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("Download .{ext}", { ext: downloadExt })}</TooltipContent>
            </Tooltip>

            {/* Export as ZIP — For bundled artifacts */}
            {fileBundle && (
              <Button
                onClick={handleExportAsZip}
                type="button"
                variant="ghost"
                disabled={!content}
                aria-label={t("Export files as ZIP")}
                className={`hidden md:flex px-2 py-1.5 rounded-lg text-[11px] font-medium transition-all disabled:opacity-40 ${
                  dark
                    ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                    : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-accent"
                }`}
              >
                {t("Export ZIP")}
              </Button>
            )}

            {/* Publish to GitHub — For bundled artifacts (Track C.3 PR 4/4) */}
            {fileBundle && (
              <Button
                onClick={() => setPublishDialogOpen(true)}
                type="button"
                variant="ghost"
                disabled={!content}
                aria-label={t("Publish to GitHub")}
                className={`hidden md:flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-all disabled:opacity-40 ${
                  dark
                    ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                    : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-accent"
                }`}
              >
                <CloudArrowUpIcon className="h-3.25 w-3.25" aria-hidden="true" />
                {t("Publish")}
              </Button>
            )}

            {fileBundle?.type === "nextjs-bundle" && (
              <Button
                onClick={handleLivePreview}
                type="button"
                variant="ghost"
                disabled={livePreview.status === "booting"}
                aria-label={t("Launch live preview sandbox")}
                className="hidden md:flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all disabled:opacity-40"
              >
                {livePreview.status === "booting" ? (
                  <>
                    <ArrowPathIcon className="h-3 w-3 animate-spin" aria-hidden="true" />
                    {t("Booting…")}
                  </>
                ) : livePreview.status === "ready" ? (
                  t("Reload Preview")
                ) : (
                  t("Live Preview")
                )}
              </Button>
            )}

            {fileBundle?.type === "nextjs-bundle" && (
              <Button
                onClick={handleDownloadSetupScript}
                type="button"
                variant="ghost"
                aria-label={t("Download setup script")}
                className="hidden md:flex px-2 py-1.5 rounded-lg text-[11px] font-medium text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
              >
                {t("Export PS")}
              </Button>
            )}

            {/* Expand */}
            {onToggleExpanded && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={onToggleExpanded}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={expanded ? t("Shrink canvas") : t("Expand canvas")}
                    className={`hidden h-7 w-7 rounded-lg transition-all lg:inline-flex ${
                      dark
                        ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                        : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-code-preview-text"
                    }`}
                  >
                    {expanded ? (
                      <ArrowsPointingInIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ArrowsPointingOutIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{expanded ? t("Shrink canvas") : t("Expand canvas")}</TooltipContent>
              </Tooltip>
            )}

            {/* Close */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onClick={onClose}
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("Close canvas")}
                  className={`h-7 w-7 rounded-lg transition-all ${
                    dark
                      ? "text-quill-muted hover:text-quill-text hover:bg-quill-border"
                      : "text-quill-code-preview-muted hover:bg-quill-code-preview-bg hover:text-quill-code-preview-muted"
                  }`}
                >
                  <XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("Close canvas")}</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {!content ? (
            /* Empty state */
            <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${dark ? "bg-quill-surface" : "bg-quill-code-preview-bg"}`}
              >
                <CodeBracketIcon className="h-5.5 w-5.5 text-quill-accent" aria-hidden="true" />
              </div>
              <div>
                <p className={`text-sm font-medium ${dark ? "text-quill-text" : "text-quill-code-preview-text-2"}`}>{t("Canvas is empty")}</p>
                <p className={`text-xs mt-1 max-w-55 ${dark ? "text-quill-muted" : "text-quill-code-preview-muted"}`}>
                  {t("Ask Nirlo to build a landing page, UI component, or write a document to see it rendered here.")}
                </p>
              </div>
            </div>
          ) : artifactParseFailed ? (
            <div className="h-full overflow-y-auto bg-quill-surface-2">
              <div className="p-5 space-y-3">
                <div className="rounded-xl border border-quill-glow-22 bg-quill-glow-10 p-3">
                  <p className="text-sm font-semibold text-quill-accent-2">{t("Builder artifact could not be parsed")}</p>
                  <p className="text-xs text-quill-code-preview-lighter mt-1">
                    {t("Ask Nirlo to build it again.")}
                  </p>
                </div>

                <div className="rounded-xl border border-quill-border bg-quill-surface-2">
                  <div className="px-3 py-2 border-b border-quill-border text-[11px] font-semibold uppercase tracking-wide text-quill-code-preview-muted-3">
                    {t("Raw response")}
                  </div>
                  <pre className="p-4 text-[12px] font-mono text-quill-muted leading-relaxed whitespace-pre-wrap break-all max-h-120 overflow-auto">
                    {content}
                  </pre>
                </div>
              </div>
            </div>
          ) : isHTML ? (
            effectiveTab === "preview" ? (
              /* Live iframe */
              <PreviewFrame
                key={htmlPreviewSrc}
                chatId={chatId}
                html={htmlPreviewSrc}
                className="w-full h-full border-0"
                title={t("Page preview")}
              />
            ) : (
              /* Code view */
              <div ref={streamContainerRef} className="h-full overflow-auto bg-quill-surface-2">
                <pre className="p-6 text-[12px] font-mono text-quill-muted leading-relaxed whitespace-pre-wrap break-all">
                  {htmlSrc}
                </pre>
              </div>
            )
          ) : fileBundle?.type === "react-app" ? (
            effectiveTab === "preview" ? (
              preview.status === "success" ? (
                <PreviewFrame
                  key={preview.html}
                  chatId={chatId}
                  html={preview.html}
                  className="w-full h-full border-0 bg-quill-surface-2"
                  title={t("React app preview")}
                />
              ) : preview.status === "auth-required" ? (
                <div className="h-full flex items-center justify-center px-6">
                  <div className="max-w-md rounded-xl border border-quill-glow-22 bg-quill-glow-10 p-4 text-center space-y-2">
                    <p className="text-sm font-semibold text-quill-accent-2">{t("Sign in required for additional previews")}</p>
                    <p className="text-xs text-quill-code-preview-lighter">
                      {systemText(
                        preview.message ?? "You used your free guest previews. Sign in to keep using live preview.",
                      )}
                    </p>
                    <a
                      href="/login"
                      className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-medium bg-quill-accent text-white hover:bg-quill-accent transition-colors"
                    >
                      {t("Sign in to preview")}
                    </a>
                  </div>
                </div>
              ) : (
                /* Loading / error states */
                <div className="flex items-center justify-center h-full gap-3 text-quill-code-preview-muted-2">
                  <ArrowPathIcon className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span className="text-sm">
                    {previewLoading
                      ? t("Building preview...")
                      : preview.status === "error"
                        ? systemText(preview.message)
                        : t("Preview unavailable.")}
                  </span>
                </div>
              )
            ) : (
              <FileBundlePreview
                files={fileBundle.payload.files}
                entry={fileBundle.payload.entry}
                type={fileBundle.type}
              />
            )
          ) : fileBundle?.type === "nextjs-bundle" && livePreview.status === "ready" && livePreview.url ? (
            <iframe
              key={livePreview.url}
              src={livePreview.url}
              // Another origin than the site, so allow-same-origin only gives the preview its own
              // storage (Next.js needs it). It cannot navigate this page or open windows.
              sandbox="allow-scripts allow-same-origin allow-forms"
              className="w-full h-full border-0 bg-quill-surface-2"
              title={t("Next.js live preview")}
            />
          ) : fileBundle?.type === "nextjs-bundle" && livePreview.status === "booting" ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-quill-code-preview-muted-2">
              <ArrowPathIcon className="h-5 w-5 animate-spin" aria-hidden="true" />
              <p className="text-sm">{t("Booting preview sandbox…")}</p>
              <p className="text-xs text-quill-muted max-w-64 text-center">
                {t("Installing dependencies and starting the dev server. This takes about 30–60 s.")}
              </p>
            </div>
          ) : fileBundle?.type === "nextjs-bundle" && livePreview.status === "error" ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 px-6">
              <div className="max-w-md rounded-xl border border-quill-glow-22 bg-quill-glow-10 p-4 text-center space-y-2">
                <p className="text-sm font-semibold text-quill-accent-2">{t("Preview sandbox failed")}</p>
                <p className="text-xs text-quill-text">{systemText(livePreview.error ?? "Preview sandbox failed.")}</p>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setLivePreview({ status: "idle" })}
                  className="text-xs px-3 py-1.5 rounded-lg border border-quill-border text-quill-muted hover:text-quill-text"
                >
                  {t("Dismiss")}
                </Button>
              </div>
            </div>
          ) : fileBundle ? (
            <div className="h-full flex flex-col">
              {fileBundle.type === "nextjs-bundle" && bundleReadiness && (
                <details className="mx-4 mt-4 rounded-xl border border-quill-border bg-quill-surface-2">
                  <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-medium text-quill-code-preview-muted-3">
                    {t("Export readiness")}
                    <span className={bundleReadiness.errors.length > 0 ? "text-quill-accent-2" : "text-quill-green"}>
                      {bundleReadiness.errors.length > 0 ? t("{n} issue(s)", { n: bundleReadiness.errors.length }) : t("Ready to export")}
                    </span>
                  </summary>
                  <div className="border-t border-quill-border p-3 space-y-1.5">
                    {bundleReadiness.errors.length > 0 && (
                      <ul className="text-xs text-quill-accent-2 space-y-1">
                        {bundleReadiness.errors.slice(0, 3).map((err) => (
                          <li key={err}>• {err}</li>
                        ))}
                      </ul>
                    )}
                    {bundleReadiness.warnings.length > 0 && (
                      <ul className="text-xs text-quill-code-preview-lighter space-y-1">
                        {bundleReadiness.warnings.slice(0, 3).map((warn) => (
                          <li key={warn}>• {warn}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </details>
              )}
              <div className="min-h-0 flex-1 mt-3">
                <FileBundlePreview
                  files={fileBundle.payload.files}
                  entry={fileBundle.payload.entry}
                  type={fileBundle.type}
                />
              </div>
            </div>
          ) : showRawStream ? (
            <div ref={streamContainerRef} className="h-full overflow-auto bg-quill-surface-2">
              <pre className="p-6 text-[12px] font-mono text-quill-muted leading-relaxed whitespace-pre-wrap break-all">
                {content}
              </pre>
            </div>
          ) : (
            /* Markdown document */
            <div className="h-full overflow-y-auto">
              <div className="px-10 py-8">
                <MarkdownDocument text={markdownSrc || content} />
              </div>
            </div>
          )}
        </div>

        {content && (
          <div className="md:hidden shrink-0 border-t border-quill-border bg-quill-surface-2 px-3 py-2 pb-safe">
            <div className="grid auto-cols-fr grid-flow-col gap-1.5 text-[11px]">
              {(isHTML || fileBundle?.type === "react-app") && (
                <Button
                  onClick={() => setPreferredTab("preview")}
                  type="button"
                  variant="outline"
                  className={`h-9 rounded-lg ${effectiveTab === "preview" ? "border-quill-glow-border text-quill-accent-2 bg-quill-glow-10" : "border-quill-border text-quill-muted"}`}
                >
                  {t("Preview")}
                </Button>
              )}
              <Button
                onClick={() => setPreferredTab("code")}
                type="button"
                variant="outline"
                className={`h-9 rounded-lg ${effectiveTab === "code" ? "border-quill-glow-border text-quill-accent-2 bg-quill-glow-10" : "border-quill-border text-quill-muted"}`}
              >
                {t("Code")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleCopy}
                className="h-9 rounded-lg border-quill-border text-quill-muted"
              >
                {copied ? t("Copied") : t("Copy")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleDownload}
                className="h-9 rounded-lg border-quill-border text-quill-muted"
              >
                {t("Save")}
              </Button>
            </div>
          </div>
        )}
      </div>

      {fileBundle && (
        <GithubPublishDialog
          open={publishDialogOpen}
          onClose={() => setPublishDialogOpen(false)}
          files={fileBundle.payload.files}
          chatId={chatId}
          defaultTitle={fileBundle.title ?? t("Nirlo artifact")}
        />
      )}
    </TooltipProvider>
  );
}
