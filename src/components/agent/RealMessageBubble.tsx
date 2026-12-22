"use client";

import { memo, useState } from "react";
import {
  ArrowPathIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardDocumentIcon,
  ExclamationCircleIcon,
  HandThumbDownIcon,
  HandThumbUpIcon,
  PaperClipIcon,
} from "@heroicons/react/24/outline";
import type { UIMessage } from "ai";
import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import Image from "next/image";
import {
  extractTextFromMessageParts,
  hasRenderableTextValue,
  isRenderableMessagePart,
  getMessageParts,
  hasRenderableAssistantContent,
  resolveAssistantFallbackText,
  normalizeVisibleText,
} from "@/lib/ai/assistant-message-utils";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { containsMarkdownTable, parseMarkdownTable, tableToTsv, type MarkdownTable } from "@/lib/ai/markdown-table";
import { ToolApprovalCard, type ToolApprovalResponder } from "@/components/agent/ToolApprovalCard";
import { IncompleteAnswerNotice } from "@/components/agent/IncompleteAnswerNotice";
import { reasonOfNotice } from "@/lib/agent/incomplete-answer";
import { copyText } from "@/lib/clipboard";

type ConversationLayoutMode = "workspace" | "chat";

// ── Tool label helpers (ported from open-cowork) ──────────────────────────────
function shortenPath(p: string): string {
  if (typeof p !== "string") return String(p);
  const segments = p.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length <= 2) return segments.join("/");
  return segments.slice(-2).join("/");
}

function getToolLabel(name: string, input: Record<string, unknown>): string {
  const inp = input ?? {};
  if (name.startsWith("mcp__")) {
    const match = name.match(/^mcp__(.+?)__(.+)$/);
    return match?.[2] ?? name;
  }
  const n = name.toLowerCase();
  if (n === "read" || n === "read_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? `Read ${shortenPath(p)}` : "Read file";
  }
  if (n === "write" || n === "write_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? `Write ${shortenPath(p)}` : "Write file";
  }
  if (n === "edit" || n === "edit_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? `Edit ${shortenPath(p)}` : "Edit file";
  }
  if (n === "bash" || n === "execute_command") {
    const cmd = String(inp.command ?? inp.cmd ?? "");
    if (cmd) return `$ ${cmd.length > 60 ? cmd.slice(0, 57) + "..." : cmd}`;
    return "Run command";
  }
  if (n === "glob") return inp.pattern ? `Glob ${String(inp.pattern)}` : "Glob";
  if (n === "grep") return inp.pattern ? `Grep "${String(inp.pattern)}"` : "Grep";
  if (n === "websearch") return inp.query ? `Search "${String(inp.query)}"` : "Web search";
  if (n === "webfetch") {
    const url = String(inp.url ?? "");
    return url ? `Fetch ${url.length > 50 ? url.slice(0, 47) + "..." : url}` : "Fetch URL";
  }
  return name;
}

// ── Reasoning preview helper (strips dangling ** from truncation boundary) ────
function renderReasoningPreview(raw: string): React.ReactNode[] {
  const text = raw.replace(/\*{1,2}(?:\.{3})?$/, (m) => (m.endsWith("...") ? "..." : ""));
  const parts: React.ReactNode[] = [];
  const regex = /\*\*(.+?)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    parts.push(
      <strong key={key++} className="font-semibold not-italic">
        {match[1]}
      </strong>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

// ── Reasoning block — collapsible with 80-char preview ───────────────────────
function ReasoningBlock({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const preview = text.length > 80 ? text.slice(0, 77) + "..." : text;
  const previewNodes = renderReasoningPreview(preview);
  return (
    <div className="w-full rounded-2xl rounded-tl-sm bg-quill-surface-2 border border-quill-border overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-quill-surface/40 transition-colors"
      >
        <span className="text-[11px] font-medium uppercase tracking-wide text-quill-muted shrink-0">Reasoning</span>
        {!expanded && (
          <span className="text-[11px] text-quill-muted/60 truncate flex-1 min-w-0 italic">{previewNodes}</span>
        )}
        <ChevronDownIcon
          className={`ml-auto h-3.5 w-3.5 text-quill-muted shrink-0 transition-transform ${
            expanded ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div className="border-t border-quill-border px-4 py-3 animate-fade-in">
          <MarkdownText text={text} />
        </div>
      )}
    </div>
  );
}

function prettyJson(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ToolCallBadge({
  toolName,
  state,
  input,
  output,
  errorText,
}: {
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: unknown;
}) {
  const isRunning = state === "input-streaming" || state === "input-available" || state === "call";
  const isDone = state === "result" || state === "output-available";
  const isError = state === "output-error";
  const inputText = prettyJson(input);
  const outputText = prettyJson(output);
  const errorOutput = prettyJson(errorText);
  const hasDetails = Boolean(inputText || outputText || errorOutput);
  const statusLabel = isRunning ? "Running" : isDone ? "Done" : isError ? "Failed" : "Pending";

  const containerClass = `w-full rounded-2xl border text-xs animate-fade-in ${
    isRunning
      ? "border-[rgba(239,68,68,0.26)] bg-quill-glow-10"
      : isDone
        ? "border-[rgba(52,211,153,0.22)] bg-quill-glow-green-06"
        : isError
          ? "border-[rgba(248,113,113,0.28)] bg-quill-glow-10"
          : "border-quill-border bg-quill-overlay"
  }`;

  const header = (
    <div className="flex w-full items-start gap-3 px-4 py-3 text-left">
      <div className="mt-0.5 shrink-0">
        {isRunning ? (
          <ArrowPathIcon className="h-3.5 w-3.5 animate-spin-slow text-quill-accent" aria-hidden="true" />
        ) : isDone ? (
          <CheckIcon className="h-3.5 w-3.5 text-quill-green" aria-hidden="true" />
        ) : isError ? (
          <ExclamationCircleIcon className="h-3.5 w-3.5 text-quill-accent-2" aria-hidden="true" />
        ) : (
          <span className="mt-0.5 block h-2.5 w-2.5 rounded-full bg-quill-muted" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-quill-text">
            {getToolLabel(toolName, (input && typeof input === "object" ? input : {}) as Record<string, unknown>)}
          </span>
          <Badge
            variant="secondary"
            className={`px-2 py-0 text-[10px] ${
              isRunning
                ? "border-[rgba(239,68,68,0.16)] bg-quill-glow-10 text-quill-accent-2"
                : isDone
                  ? "border-[rgba(52,211,153,0.16)] bg-quill-glow-green-10 text-quill-green"
                  : isError
                    ? "border-[rgba(248,113,113,0.18)] bg-quill-glow-10 text-quill-accent-2"
                    : "text-quill-muted"
            }`}
          >
            {statusLabel}
          </Badge>
          <span className="text-[11px] text-quill-muted">Tool step</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-quill-muted">
          {isRunning
            ? "Nirlo is waiting for this tool to finish."
            : isDone
              ? "Tool result is ready."
              : isError
                ? "Tool returned an error."
                : "Tool queued."}
        </p>
      </div>
    </div>
  );

  if (!hasDetails) {
    return <div className={containerClass}>{header}</div>;
  }

  return (
    <Collapsible className={containerClass}>
      <CollapsibleTrigger className="group w-full">
        <div className="flex w-full items-start gap-3 text-left">
          <div className="flex-1">{header}</div>
          <div className="px-4 py-3">
            <ChevronDownIcon
              className="mt-0.5 h-3.5 w-3.5 text-quill-muted transition-transform group-data-[state=open]:rotate-180"
              aria-hidden="true"
            />
          </div>
        </div>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-quill-border/80 px-4 py-3">
        <div className="grid gap-3">
          {inputText && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-muted">Input</span>
              <pre className="overflow-x-auto rounded-xl border border-quill-border bg-quill-surface-2 p-3 font-mono text-[11px] leading-relaxed text-quill-muted">
                {inputText}
              </pre>
            </div>
          )}
          {outputText && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-muted">Output</span>
              <pre className="overflow-x-auto rounded-xl border border-quill-border bg-quill-surface-2 p-3 font-mono text-[11px] leading-relaxed text-quill-muted">
                {outputText}
              </pre>
            </div>
          )}
          {errorOutput && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-accent-2">Error</span>
              <pre className="overflow-x-auto rounded-xl border border-[rgba(248,113,113,0.24)] bg-quill-glow-10 p-3 font-mono text-[11px] leading-relaxed text-quill-accent-2">
                {errorOutput}
              </pre>
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const INLINE_LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

function renderInline(text: string) {
  const parts = text.split(/(\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return parts.map((part, i) => {
    const link = part.match(INLINE_LINK);
    if (link) {
      const [, label, href] = link;
      // Only web links become clickable; anything else (javascript:, data:…) stays text.
      if (!/^https?:\/\//i.test(href)) return label;
      return (
        <a
          key={i}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-quill-accent underline underline-offset-2 break-words"
        >
          {label}
        </a>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold text-quill-text">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={i} className="px-1 py-0.5 rounded bg-quill-border text-quill-accent-2 text-[12px] font-mono">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={i} className="italic text-quill-muted">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (await copyText(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="my-2 rounded-xl overflow-hidden border border-quill-border">
      <div className="flex items-center justify-between gap-2 bg-quill-surface-2 border-b border-quill-border px-3 py-1.5">
        <span className="text-[10px] text-quill-muted font-mono uppercase tracking-wide">{lang || "code"}</span>
        <MessageActions>
          <MessageAction
            tooltip={copied ? "Copied!" : "Copy code"}
            label={copied ? "Copied" : "Copy code"}
            onClick={handleCopy}
          >
            {copied ? (
              <CheckIcon className="h-3 w-3 text-quill-green" aria-hidden="true" />
            ) : (
              <ClipboardDocumentIcon className="h-3 w-3 text-quill-muted" aria-hidden="true" />
            )}
          </MessageAction>
        </MessageActions>
      </div>
      <div className="relative bg-quill-surface-2">
        <pre className="p-4 md:p-4 overflow-x-auto text-[11px] md:text-[12px] font-mono text-quill-muted leading-relaxed">
          <code>{code}</code>
        </pre>
        {/* Mobile scroll hint */}
        <div className="md:hidden absolute right-0 top-0 bottom-0 w-6 bg-linear-to-l from-quill-surface-2 to-transparent pointer-events-none flex items-center justify-end pr-1">
          <svg className="w-3 h-3 text-quill-muted/40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </div>
      </div>
    </div>
  );
}

const TABLE_ALIGN_CLASS = { left: "text-left", center: "text-center", right: "text-right" } as const;

function MarkdownTableView({ table }: { table: MarkdownTable }) {
  const alignClass = (c: number) => TABLE_ALIGN_CLASS[table.align[c] ?? "left"];
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (await copyText(tableToTsv(table))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="my-2">
      <div className="flex justify-end">
        <MessageActions>
          <MessageAction
            tooltip={copied ? "Copied!" : "Copy table"}
            label={copied ? "Copied" : "Copy table"}
            onClick={handleCopy}
          >
            {copied ? (
              <CheckIcon className="h-3 w-3 text-quill-green" aria-hidden="true" />
            ) : (
              <ClipboardDocumentIcon className="h-3 w-3 text-quill-muted" aria-hidden="true" />
            )}
          </MessageAction>
        </MessageActions>
      </div>
      {/* Wide tables scroll sideways inside the bubble instead of stretching the page on mobile. */}
      <div
        className="max-w-full overflow-x-auto rounded-xl border border-quill-border"
        role="region"
        aria-label="Table"
        tabIndex={0}
      >
        <table className="min-w-full border-collapse text-[13px] leading-snug">
          <thead className="bg-quill-surface-2">
            <tr>
              {table.header.map((cell, c) => (
                <th
                  key={c}
                  scope="col"
                  className={`border-b border-quill-border px-3 py-2 font-semibold text-quill-text whitespace-nowrap ${alignClass(c)}`}
                >
                  {renderInline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r} className="border-b border-quill-border last:border-b-0">
                {row.map((cell, c) => (
                  <td key={c} className={`px-3 py-2 align-top text-quill-text min-w-24 ${alignClass(c)}`}>
                    {renderInline(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MarkdownText({ text }: { text: string }) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      elements.push(<CodeBlock key={i} lang={lang} code={codeLines.join("\n")} />);
      i++;
      continue;
    }

    // Markdown image: ![alt](url)
    const imageMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imageMatch) {
      const [, alt, src] = imageMatch;
      elements.push(
        <div key={i} className="my-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt || "Generated image"}
            className="rounded-xl max-w-full max-h-100 object-contain border border-quill-border"
          />
          {alt && <p className="text-[11px] text-quill-muted mt-1.5 italic">{alt}</p>}
        </div>,
      );
      i++;
      continue;
    }

    const table = parseMarkdownTable(lines, i);
    if (table) {
      elements.push(<MarkdownTableView key={i} table={table} />);
      i = table.end;
      continue;
    }

    if (line.startsWith("# ")) {
      elements.push(
        <h1 key={i} className="text-base font-bold text-quill-text mt-3 mb-1">
          {renderInline(line.slice(2))}
        </h1>,
      );
    } else if (line.startsWith("## ")) {
      elements.push(
        <h2 key={i} className="text-sm font-bold text-quill-text mt-2.5 mb-0.5">
          {renderInline(line.slice(3))}
        </h2>,
      );
    } else if (line.startsWith("### ")) {
      elements.push(
        <h3 key={i} className="text-sm font-semibold text-quill-muted mt-2 mb-0.5">
          {renderInline(line.slice(4))}
        </h3>,
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      elements.push(
        <div key={i} className="flex gap-2 pl-2">
          <span className="text-quill-accent mt-0.5 shrink-0">•</span>
          <span>{renderInline(line.slice(2))}</span>
        </div>,
      );
    } else if (/^\d+\. /.test(line)) {
      const match = line.match(/^(\d+)\. (.*)/);
      if (match) {
        elements.push(
          <div key={i} className="flex gap-2 pl-2">
            <span className="text-quill-accent shrink-0 tabular-nums">{match[1]}.</span>
            <span>{renderInline(match[2])}</span>
          </div>,
        );
      }
    } else if (line.startsWith("> ")) {
      elements.push(
        <blockquote key={i} className="pl-3 border-l-2 border-quill-accent text-quill-muted italic my-1">
          {renderInline(line.slice(2))}
        </blockquote>,
      );
    } else if (line === "" || line === "---" || line === "***") {
      elements.push(<div key={i} className="h-2" />);
    } else {
      elements.push(<p key={i}>{renderInline(line)}</p>);
    }

    i++;
  }

  return <div className="text-[15px] leading-[1.65] space-y-1.5">{elements}</div>;
}

function hasMarkdownSyntax(text: string): boolean {
  return (
    /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|>\s)|```|`[^`]|!?\[[^\]]*\]\([^)]*\)|\*\*|__/.test(text) ||
    containsMarkdownTable(text)
  );
}

function ArtifactSummary({ text, onOpenCanvas }: { text: string; onOpenCanvas?: (content: string) => void }) {
  const artifact = parseBuilderArtifact(text);
  if (!artifact) return null;

  const action = onOpenCanvas ? (
    <Button
      onClick={() => onOpenCanvas(text)}
      variant="outline"
      size="sm"
      className="shrink-0 h-auto rounded-xl border-[rgba(239,68,68,0.2)] bg-quill-glow-10 px-3 py-1.5 text-[10px] font-medium text-quill-accent-2 hover:bg-quill-glow-22 hover:text-quill-accent"
      title="Open this artifact"
      aria-label="Open this artifact"
    >
      Open artifact
    </Button>
  ) : null;

  const artifactBadge =
    artifact.type === "page"
      ? "Live page"
      : artifact.type === "react-app"
        ? "React app"
        : artifact.type === "nextjs-bundle"
          ? "Next.js bundle"
          : "Document";

  const shellClass =
    "w-full rounded-2xl border border-quill-border bg-[linear-gradient(180deg,rgba(255,255,255,0.02),rgba(255,255,255,0))] px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.18)]";

  if (artifact.type === "page") {
    return (
      <div className={shellClass}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-quill-border bg-quill-surface px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-quill-muted">
                {artifactBadge}
              </span>
              <span className="rounded-full border border-[rgba(52,211,153,0.2)] bg-quill-glow-green-08 px-2.5 py-1 text-[10px] font-medium text-quill-green">
                Preview ready
              </span>
            </div>
            <div className="text-sm font-medium text-quill-text">Page artifact is ready for visual review.</div>
            <div className="mt-1 text-xs leading-5 text-quill-muted">
              Open the artifact to review layout, refine sections, and keep approved parts fixed.
            </div>
          </div>
          {action}
        </div>
      </div>
    );
  }

  if (artifact.type === "react-app" || artifact.type === "nextjs-bundle") {
    const fileCount = Object.keys(artifact.payload.files ?? {}).length;
    return (
      <div className={shellClass}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-quill-border bg-quill-surface px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-quill-muted">
                {artifactBadge}
              </span>
              <span className="rounded-full border border-[rgba(239,68,68,0.18)] bg-quill-glow-10 px-2.5 py-1 text-[10px] font-medium text-quill-accent-2">
                {fileCount} files
              </span>
              <span className="rounded-full border border-quill-border bg-quill-surface px-2.5 py-1 text-[10px] text-quill-muted">
                Exportable
              </span>
            </div>
            <div className="text-sm font-medium text-quill-text">
              {artifact.type === "react-app"
                ? "Interactive app artifact is ready."
                : "Bundle artifact is ready for inspection."}
            </div>
            <div className="mt-1 text-xs leading-5 text-quill-muted">
              Review files, validate structure, then export when the implementation looks right.
            </div>
          </div>
          {action}
        </div>
      </div>
    );
  }

  if (artifact.type === "document") {
    return (
      <div className={shellClass}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-quill-border bg-quill-surface px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-quill-muted">
                {artifactBadge}
              </span>
              <span className="rounded-full border border-[rgba(52,211,153,0.2)] bg-quill-glow-green-08 px-2.5 py-1 text-[10px] font-medium text-quill-green">
                Readable
              </span>
            </div>
            <div className="text-sm font-medium text-quill-text">Document artifact is ready to review and export.</div>
            <div className="mt-1 text-xs leading-5 text-quill-muted">
              Open the artifact to read the full document, tighten sections, and export the final version.
            </div>
          </div>
          {action}
        </div>
      </div>
    );
  }

  return null;
}

// Touch screens have no hover: keep the response actions visible there and only
// reveal them on hover or focus for a mouse or trackpad (pointer: fine).
export const CONTEXTUAL_ACTIONS_VISIBILITY_CLASS =
  "opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100";

export const RealMessageBubble = memo(function RealMessageBubble({
  message,
  onOpenCanvasFromMessage,
  onRegenerate,
  onContinue,
  layoutMode = "workspace",
  showAssistantAvatar = false,
  assistantBubbles = false,
  contextualActions = true,
  compact = false,
  isStreaming = false,
  onToolApprovalResponse,
}: {
  message: UIMessage;
  onOpenCanvasFromMessage?: (content: string) => void;
  onRegenerate?: () => void;
  /** Set on the latest assistant message only: asks for the rest of a cut answer. */
  onContinue?: () => void;
  layoutMode?: ConversationLayoutMode;
  showAssistantAvatar?: boolean;
  assistantBubbles?: boolean;
  contextualActions?: boolean;
  compact?: boolean;
  isStreaming?: boolean;
  /** Set on the latest assistant message only: answers its tool approval requests. */
  onToolApprovalResponse?: ToolApprovalResponder;
}) {
  const [copied, setCopied] = useState(false);
  const [reaction, setReaction] = useState<"like" | "dislike" | null>(null);
  const isUser = message.role === "user";
  const parts = getMessageParts(message);
  const isAssistant = !isUser && message.role === "assistant";
  const assistantPlainText = isAssistant ? extractTextFromMessageParts(parts as unknown[]) : "";
  const reasoningSummaryText = isAssistant
    ? parts
        .filter((part) => part.type === "reasoning")
        .map((part) => normalizeVisibleText(part.text))
        .filter((text) => hasRenderableTextValue(text))
        .join("\n\n")
    : "";
  const canReact = isAssistant && hasRenderableTextValue(assistantPlainText);
  const actionButtonBaseClass =
    "flex h-11 w-11 items-center justify-center rounded-full border border-transparent transition-all pointer-fine:h-8 pointer-fine:w-8";
  const actionIconClass = "h-[18px] w-[18px] pointer-fine:h-4 pointer-fine:w-4";
  const speakerLabel = isUser ? "You" : "Nirlo";
  const useWorkspaceStyle = layoutMode === "workspace";
  const hideAssistantAvatar = isAssistant && useWorkspaceStyle && !showAssistantAvatar;
  const hideUserAvatar = isUser && useWorkspaceStyle;
  const showSpeakerLabel = useWorkspaceStyle;
  const showAssistantBubble = !isAssistant || !useWorkspaceStyle || assistantBubbles;
  const showResponseActions = canReact && !isStreaming;

  const handleCopy = async () => {
    if (!assistantPlainText) return;
    if (await copyText(assistantPlainText)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const renderedPartEntries = parts.map((part, i) => {
    // Text part
    if (part.type === "text") {
      const text = normalizeVisibleText(part.text);
      if (!hasRenderableTextValue(text)) return { kind: "text" as const, node: null };

      if (isAssistant && reasonOfNotice(text)) {
        return {
          kind: "text" as const,
          node: <IncompleteAnswerNotice key={i} text={text} onContinue={onContinue} onRetry={onRegenerate} />,
        };
      }

      const hasArtifact = !isUser && Boolean(parseBuilderArtifact(text));

      const node = isUser ? (
        <div
          key={i}
          className="px-4 py-3 rounded-2xl rounded-tr-sm bg-quill-surface-2 border border-quill-border-2 text-quill-text text-[15px] leading-[1.65]"
        >
          {text}
        </div>
      ) : (
        <div
          key={i}
          className={
            showAssistantBubble
              ? "px-4 py-3 rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text w-full"
              : "w-full text-quill-text"
          }
        >
          {hasArtifact ? (
            <ArtifactSummary text={text} onOpenCanvas={onOpenCanvasFromMessage} />
          ) : hasMarkdownSyntax(text) ? (
            <MarkdownText text={text} />
          ) : (
            <p className="text-[15px] leading-[1.65] whitespace-pre-wrap wrap-break-word">{text}</p>
          )}
        </div>
      );

      return { kind: "text" as const, node };
    }

    if (part.type === "reasoning") {
      return { kind: "reasoning" as const, node: null };
    }

    // File part (user attachments + generated images)
    if (part.type === "file") {
      const filePart = part as { type: "file"; mediaType: string; url: string; filename?: string };
      if (filePart.mediaType.startsWith("image/")) {
        return {
          kind: "file" as const,
          node: (
            <div key={i} className="rounded-xl overflow-hidden border border-quill-border max-w-70">
              <Image
                src={filePart.url}
                alt={filePart.filename ?? "Attached image"}
                width={280}
                height={280}
                className="object-contain w-full"
                unoptimized
              />
            </div>
          ),
        };
      }

      return {
        kind: "file" as const,
        node: (
          <a
            key={i}
            href={filePart.url}
            target="_blank"
            rel="noreferrer noopener"
            download={filePart.filename ?? true}
            title="Open attachment"
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-quill-border border border-quill-border-2 text-xs text-quill-muted"
          >
            <PaperClipIcon className="h-3.25 w-3.25 text-quill-accent" aria-hidden="true" />
            <span className="max-w-40 truncate">{filePart.filename ?? "Attached file"}</span>
          </a>
        ),
      };
    }

    if (part.type === "dynamic-tool" || (typeof part.type === "string" && part.type.startsWith("tool-"))) {
      if (!isRenderableMessagePart(part)) {
        return { kind: "tool" as const, node: null };
      }

      const toolPart = part as {
        type: string;
        toolName?: string;
        state: string;
        input?: unknown;
        output?: unknown;
        errorText?: unknown;
        error?: unknown;
        result?: unknown;
        approval?: { id?: unknown; approved?: unknown };
      };
      const name =
        normalizeVisibleText(toolPart.toolName) || normalizeVisibleText(part.type.replace(/^tool-/, "")) || "Tool";

      if (
        toolPart.state === "approval-requested" ||
        toolPart.state === "approval-responded" ||
        toolPart.state === "output-denied"
      ) {
        // A call that waits for the user counts as content: without it the message has no text
        // and would show the "could not render" fallback instead of the buttons.
        return {
          kind: "approval" as const,
          node: (
            <ToolApprovalCard
              key={i}
              toolName={name}
              state={toolPart.state}
              input={toolPart.input}
              approvalId={typeof toolPart.approval?.id === "string" ? toolPart.approval.id : undefined}
              approved={typeof toolPart.approval?.approved === "boolean" ? toolPart.approval.approved : undefined}
              onRespond={onToolApprovalResponse}
            />
          ),
        };
      }
      const state = normalizeVisibleText(toolPart.state) || "output-available";
      const output = toolPart.output ?? toolPart.result;
      const errorText = toolPart.errorText ?? toolPart.error;

      return {
        kind: "tool" as const,
        node: (
          <ToolCallBadge
            key={i}
            toolName={name}
            state={state}
            input={toolPart.input}
            output={output}
            errorText={errorText}
          />
        ),
      };
    }

    if (part.type === "step-start") {
      return { kind: "other" as const, node: null };
    }

    return { kind: "other" as const, node: null };
  });

  const reasoningParts = hasRenderableTextValue(reasoningSummaryText)
    ? [<ReasoningBlock key="reasoning-summary" text={reasoningSummaryText} />]
    : [];

  const primaryParts = renderedPartEntries
    .filter((entry) => entry.kind !== "reasoning" && Boolean(entry.node))
    .map((entry) => entry.node)
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  const renderedParts = [...reasoningParts, ...primaryParts];

  const hasPrimaryAssistantContent = renderedPartEntries.some(
    (entry) =>
      Boolean(entry.node) &&
      (entry.kind === "text" || entry.kind === "reasoning" || entry.kind === "file" || entry.kind === "approval"),
  );

  if (renderedParts.length === 0) {
    if (isAssistant) {
      const fallbackText = resolveAssistantFallbackText(assistantPlainText, isStreaming);

      return (
        <div className="group flex items-start gap-3 animate-fade-in">
          {hideAssistantAvatar ? (
            <div className="w-1 shrink-0" aria-hidden="true" />
          ) : (
            <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
              <QuillLogo size={16} />
            </div>
          )}
          <div className="flex min-w-0 max-w-[min(100%,52rem)] flex-col gap-2 items-start">
            {showSpeakerLabel && (
              <div className="px-1 text-[10px] font-medium uppercase tracking-[0.18em] text-quill-muted">
                {speakerLabel}
              </div>
            )}
            <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text w-full">
              <MarkdownText text={fallbackText} />
            </div>
          </div>
        </div>
      );
    }

    return null;
  }

  if (isAssistant && !hasPrimaryAssistantContent) {
    const fallbackText = resolveAssistantFallbackText(assistantPlainText, isStreaming);

    return (
      <div className="group flex items-start gap-3 animate-fade-in">
        {hideAssistantAvatar ? (
          <div className="w-1 shrink-0" aria-hidden="true" />
        ) : (
          <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
            <QuillLogo size={16} />
          </div>
        )}
        <div className="flex min-w-0 max-w-[min(100%,52rem)] flex-col gap-2 items-start">
          {showSpeakerLabel && (
            <div className="px-1 text-[10px] font-medium uppercase tracking-[0.18em] text-quill-muted">
              {speakerLabel}
            </div>
          )}
          <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text w-full">
            <MarkdownText text={fallbackText} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`group flex items-start gap-3 animate-fade-in ${isUser ? "flex-row-reverse" : ""}`}>
      {/* Avatar */}
      {isUser && !hideUserAvatar ? (
        <div className="w-7 h-7 rounded-full bg-quill-accent-2 flex items-center justify-center text-[11px] font-bold text-white shrink-0 mt-0.5">
          U
        </div>
      ) : !isUser && !hideAssistantAvatar ? (
        <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
          <QuillLogo size={16} />
        </div>
      ) : (
        <div className="w-1 shrink-0" aria-hidden="true" />
      )}

      {/* Content */}
      <div
        className={`flex min-w-0 max-w-[min(100%,52rem)] flex-col ${compact ? "gap-1" : "gap-2"} ${
          isUser ? "items-end" : "items-start"
        }`}
      >
        {showSpeakerLabel && (
          <div className="px-1 text-[10px] font-medium uppercase tracking-[0.18em] text-quill-muted">
            {speakerLabel}
          </div>
        )}
        {reasoningParts}
        {primaryParts}
        {showResponseActions && (
          <div
            className={`relative mt-1 transition-opacity ${
              contextualActions ? CONTEXTUAL_ACTIONS_VISIBILITY_CLASS : "opacity-100"
            }`}
          >
            <MessageActions className="gap-px rounded-full border border-quill-border bg-quill-overlay px-1 py-1 sm:gap-0.5">
              {/* Like */}
              <MessageAction
                tooltip="Good response"
                label="Like assistant message"
                onClick={() => setReaction((r) => (r === "like" ? null : "like"))}
                className={`${actionButtonBaseClass} ${
                  reaction === "like"
                    ? "border-[rgba(52,211,153,0.18)] bg-quill-glow-green-12 text-quill-green"
                    : "text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2"
                }`}
              >
                <HandThumbUpIcon className={actionIconClass} aria-hidden="true" />
              </MessageAction>
              {/* Dislike */}
              <MessageAction
                tooltip="Bad response"
                label="Dislike assistant message"
                onClick={() => setReaction((r) => (r === "dislike" ? null : "dislike"))}
                className={`${actionButtonBaseClass} ${
                  reaction === "dislike"
                    ? "border-[rgba(248,113,113,0.18)] bg-quill-glow-10 text-quill-accent-2"
                    : "text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2"
                }`}
              >
                <HandThumbDownIcon className={actionIconClass} aria-hidden="true" />
              </MessageAction>
              {/* Regenerate */}
              {onRegenerate && (
                <MessageAction
                  tooltip="Regenerate response"
                  label="Regenerate response"
                  onClick={onRegenerate}
                  className={`${actionButtonBaseClass} text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2`}
                >
                  <ArrowPathIcon className={actionIconClass} aria-hidden="true" />
                </MessageAction>
              )}
              {/* Copy */}
              <MessageAction
                tooltip={copied ? "Copied!" : "Copy"}
                label="Copy assistant message"
                onClick={handleCopy}
                className={`${actionButtonBaseClass} ${
                  copied
                    ? "border-[rgba(52,211,153,0.18)] bg-quill-glow-green-12 text-quill-green"
                    : "text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2"
                }`}
              >
                {copied ? (
                  <CheckIcon className={actionIconClass} aria-hidden="true" />
                ) : (
                  <ClipboardDocumentIcon className={actionIconClass} aria-hidden="true" />
                )}
              </MessageAction>
            </MessageActions>
            {copied && (
              <span
                className="absolute -top-7 right-2 rounded-md border border-[rgba(52,211,153,0.25)] bg-quill-glow-green-10 px-2 py-0.5 text-[10px] font-medium text-quill-green whitespace-nowrap pointer-events-none"
                aria-live="polite"
              >
                Copied!
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

RealMessageBubble.displayName = "RealMessageBubble";
