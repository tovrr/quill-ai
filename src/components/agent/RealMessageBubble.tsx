"use client";

import { memo, useState } from "react";
import {
  ArrowPathIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardDocumentIcon,
  DocumentTextIcon,
  ExclamationCircleIcon,
  FlagIcon,
  PaperClipIcon,
} from "@heroicons/react/24/outline";
import type { UIMessage } from "ai";
import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { NirloWordmark, QuillLogo } from "@/components/ui/QuillLogo";
import { Button } from "@/components/ui/button";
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
import { holdsPageCode, isCreationUnfinished, isPageCode, splitPage, unfinishedTitle } from "@/lib/builder/creation-stream";
import { isUnreadableCreation, parseBuilderArtifact, textAroundCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { taskItem } from "@/lib/ai/markdown-plain";
import { containsMarkdownTable, parseMarkdownTable } from "@/lib/ai/markdown-table";
import { MarkdownTableView } from "@/components/agent/MarkdownTableView";
import { BuildSteps } from "@/components/agent/BuildSteps";
import type { BuildProgress } from "@/lib/chat/build-steps";
import { ToolApprovalCard, type ToolApprovalResponder } from "@/components/agent/ToolApprovalCard";
import { ReportAnswerDialog } from "@/components/agent/ReportAnswer";
import { IncompleteAnswerNotice } from "@/components/agent/IncompleteAnswerNotice";
import { reasonOfNotice } from "@/lib/agent/incomplete-answer";
import { imageNotSharedText } from "@/lib/chat/shared-message";
import type { SendReport } from "@/lib/chat/answer-report";
import { copyText } from "@/lib/clipboard";
import { canvasSource } from "@/components/agent/canvas-utils";
import { useAnswerText, useSystemText, useT } from "@/components/LocaleProvider";
import { splitNotices } from "@/lib/i18n/system-texts";
import type { Message, Translate } from "@/lib/i18n/translate";

type ConversationLayoutMode = "workspace" | "chat";

// ── Tool label helpers (ported from open-cowork) ──────────────────────────────
function shortenPath(p: string): string {
  if (typeof p !== "string") return String(p);
  const segments = p.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length <= 2) return segments.join("/");
  return segments.slice(-2).join("/");
}

function getToolLabel(name: string, input: Record<string, unknown>, t: Translate): string {
  const inp = input ?? {};
  if (name.startsWith("mcp__")) {
    const match = name.match(/^mcp__(.+?)__(.+)$/);
    return match?.[2] ?? name;
  }
  const n = name.toLowerCase();
  if (n === "read" || n === "read_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? t("Read {path}", { path: shortenPath(p) }) : t("Read file");
  }
  if (n === "write" || n === "write_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? t("Write {path}", { path: shortenPath(p) }) : t("Write file");
  }
  if (n === "edit" || n === "edit_file") {
    const p = String(inp.file_path ?? inp.path ?? "");
    return p ? t("Edit {path}", { path: shortenPath(p) }) : t("Edit file");
  }
  if (n === "bash" || n === "execute_command") {
    const cmd = String(inp.command ?? inp.cmd ?? "");
    if (cmd) return `$ ${cmd.length > 60 ? cmd.slice(0, 57) + "..." : cmd}`;
    return t("Run command");
  }
  if (n === "glob") return inp.pattern ? `Glob ${String(inp.pattern)}` : "Glob";
  if (n === "grep") return inp.pattern ? `Grep "${String(inp.pattern)}"` : "Grep";
  if (n === "websearch") return inp.query ? t('Search "{query}"', { query: String(inp.query) }) : t("Web search");
  if (n === "webfetch") {
    const url = String(inp.url ?? "");
    return url ? t("Fetch {url}", { url: url.length > 50 ? url.slice(0, 47) + "..." : url }) : t("Fetch URL");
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
  const t = useT();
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
        <span className="text-[11px] font-medium uppercase tracking-wide text-quill-muted shrink-0">{t("Reasoning")}</span>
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
  const t = useT();
  const isRunning = state === "input-streaming" || state === "input-available" || state === "call";
  const isDone = state === "result" || state === "output-available";
  const isError = state === "output-error";
  const inputText = prettyJson(input);
  const outputText = prettyJson(output);
  const errorOutput = prettyJson(errorText);
  const hasDetails = Boolean(inputText || outputText || errorOutput);
  const statusLabel = isRunning ? t("Running") : isDone ? t("Done") : isError ? t("Failed") : t("Pending");

  const label = getToolLabel(toolName, (input && typeof input === "object" ? input : {}) as Record<string, unknown>, t);
  const containerClass = "w-full text-[13px] text-quill-muted animate-fade-in";

  // One quiet line per step, so the answer stays in front. Only a failure stands out.
  const header = (
    <>
      {isRunning ? (
        <ArrowPathIcon className="h-3.5 w-3.5 shrink-0 animate-spin-slow" aria-hidden="true" />
      ) : isDone ? (
        <CheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : isError ? (
        <ExclamationCircleIcon className="h-3.5 w-3.5 shrink-0 text-quill-accent-2" aria-hidden="true" />
      ) : (
        <span className="mx-1 h-1.5 w-1.5 shrink-0 rounded-full bg-quill-muted" aria-hidden="true" />
      )}
      <span className="min-w-0 truncate">{label}</span>
      <span className={isDone ? "sr-only" : `shrink-0 ${isError ? "text-quill-accent-2" : ""}`}>{statusLabel}</span>
    </>
  );

  if (!hasDetails) {
    return <div className={`${containerClass} flex min-h-8 items-center gap-2`}>{header}</div>;
  }

  return (
    <Collapsible className={containerClass}>
      <CollapsibleTrigger className="group flex min-h-8 max-w-full items-center gap-2 rounded-md text-left hover:text-quill-text">
        {header}
        <ChevronDownIcon
          className="h-3.5 w-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-2 pl-5.5 pt-1">
        <div className="grid gap-3">
          {inputText && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-muted">{t("Input")}</span>
              <pre className="overflow-x-auto rounded-xl border border-quill-border bg-quill-surface-2 p-3 font-mono text-[11px] leading-relaxed text-quill-muted">
                {inputText}
              </pre>
            </div>
          )}
          {outputText && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-muted">{t("Output")}</span>
              <pre className="overflow-x-auto rounded-xl border border-quill-border bg-quill-surface-2 p-3 font-mono text-[11px] leading-relaxed text-quill-muted">
                {outputText}
              </pre>
            </div>
          )}
          {errorOutput && (
            <div className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-quill-accent-2">{t("Error")}</span>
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

/** Only a web link becomes clickable; anything else (javascript:, data:…) stays text. */
function WebLink({ label, href }: { label: string; href: string }) {
  if (!/^https?:\/\//i.test(href)) return label;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-quill-accent underline underline-offset-2"
    >
      {label}
    </a>
  );
}

function renderInline(text: string) {
  const parts = text.split(/(\[[^[\]]+\]\([^)\s]{1,2048}\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return parts.map((part, i) => {
    const link = part.match(INLINE_LINK);
    if (link) {
      return <WebLink key={i} label={link[1]} href={link[2]} />;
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

/** `isBox`: a fixed height, with its own scroll. */
function CodeBlock({ lang, code, isBox = false }: { lang: string; code: string; isBox?: boolean }) {
  const t = useT();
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
            tooltip={copied ? t("Copied!") : t("Copy code")}
            label={copied ? t("Copied") : t("Copy code")}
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
        <pre
          tabIndex={isBox ? 0 : undefined}
          className={`${isBox ? "max-h-80 overflow-y-auto " : ""}p-4 md:p-4 overflow-x-auto text-[11px] md:text-[12px] font-mono text-quill-muted leading-relaxed`}
        >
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

const FENCE = /^(\s*)```(.*)$/;
const LIST_ITEM = /^(\s*)(?:[-*]|(\d+[.)]))\s+(.*)$/;
/** Left space of a list item, by depth. */
const LIST_INDENT_CLASS = ["pl-2", "pl-7", "pl-12", "pl-17", "pl-22", "pl-27"];

/** Columns before the text, a tab counting for four. */
const indentOf = (space: string) => space.replace(/\t/g, "    ").length;

/** Images of the conversation: saved, or not saved yet (data:). Any other is linked, as in the Canvas. */
const OWN_IMAGE = /^(?:\/api\/files\/[\w-]+$|data:image\/)/;

/**
 * `images={false}`: an image is named, not shown. `images="link"`: a link to it is shown.
 * `boxPages`: the code of a page is in a box, for the chat, where the Canvas shows the page.
 */
export function MarkdownText({ text, images = true, boxPages = false }: { text: string; images?: boolean | "link"; boxPages?: boolean }) {
  const t = useT();
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  // The indents of the lists around the current line: a deeper one opens a sub-list.
  let listIndents: number[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const item = line.match(LIST_ITEM);
    // A line that is not indented ends the list. An empty one may only separate two items.
    if (!item && /^\S/.test(line)) listIndents = [];

    // Fenced code block
    const fence = line.match(FENCE);
    if (fence) {
      const [, indent, lang] = fence;
      const codeLines: string[] = [];
      i++;
      // A block inside a list item is indented with it, and so is its end.
      while (i < lines.length && !(indent ? lines[i].trimStart() : lines[i]).startsWith("```")) {
        codeLines.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i].trimStart());
        i++;
      }
      const code = codeLines.join("\n");
      elements.push(<CodeBlock key={i} lang={lang.trim()} code={code} isBox={boxPages && isPageCode(code)} />);
      i++;
      continue;
    }

    // Markdown image: ![alt](url)
    const imageMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imageMatch) {
      const [, alt, address] = imageMatch;
      // An address may be followed by a title: ![alt](url "title").
      const src = address.match(/^(\S+)\s+["']/)?.[1] ?? address.trim();
      if (!images) {
        elements.push(<p key={i}>{imageNotSharedText(alt)}</p>);
        i++;
        continue;
      }
      if (images === "link" || !OWN_IMAGE.test(src)) {
        elements.push(
          <p key={i}>
            <WebLink label={alt.trim() || src} href={src} />
          </p>,
        );
        i++;
        continue;
      }
      elements.push(
        <div key={i} className="my-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt || t("Generated image")}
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
      elements.push(<MarkdownTableView key={i} table={table} renderCell={renderInline} />);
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
    } else if (item) {
      const [, space, number, content] = item;
      const task = number ? null : taskItem(content);
      const indent = indentOf(space);
      listIndents = [...listIndents.filter((open) => open < indent), indent];
      const depth = Math.min(listIndents.length, LIST_INDENT_CLASS.length) - 1;
      elements.push(
        <div key={i} className={`flex gap-2 ${LIST_INDENT_CLASS[depth]}`}>
          {number ? (
            <span className="text-quill-accent shrink-0 tabular-nums">{number}</span>
          ) : (
            <span className="text-quill-accent mt-0.5 shrink-0">{task ? task.box : depth === 0 ? "•" : "◦"}</span>
          )}
          <span className="min-w-0">{renderInline(task ? task.text : content)}</span>
        </div>,
      );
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

  // A long link or inline code breaks anywhere, so that it never makes the message wider than the screen.
  return <div className="wrap-anywhere text-[15px] leading-[1.65] space-y-1.5">{elements}</div>;
}

export function hasMarkdownSyntax(text: string): boolean {
  return (
    /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|>\s)|```|`[^`]|!?\[[^[\]]*\]\(|\*\*|__/.test(text) ||
    containsMarkdownTable(text)
  );
}

export const ARTIFACT_KIND_LABELS: Record<BuilderArtifactType, Message> = {
  page: "Page",
  "react-app": "React app",
  "nextjs-bundle": "Next.js bundle",
  document: "Document",
};

/**
 * What "Copy" gives for an answer: the page, document or files it holds, without the envelope, and
 * the text around them. The whole answer when it is not sure where the creation ends.
 */
export function answerToCopy(text: string): string {
  const around = textAroundCreation(text);
  if (!around) return text;
  return [around[0].trim(), canvasSource(text).copy, around[1].trim()].filter(Boolean).join("\n\n");
}

function ArtifactSummary({
  text,
  version,
  isOldVersion,
  onOpenCanvas,
}: {
  text: string;
  version?: number;
  isOldVersion?: boolean;
  onOpenCanvas?: (content: string) => void;
}) {
  const t = useT();
  const artifact = parseBuilderArtifact(text);
  if (!artifact) return null;

  const kind = t(ARTIFACT_KIND_LABELS[artifact.type]);
  const title = artifact.title?.trim() || kind;

  if (version !== undefined && isOldVersion && onOpenCanvas) {
    const name = t("Version {n}", { n: version });
    return (
      <div className="flex w-full items-center gap-3 px-4 text-xs text-quill-muted">
        <span className="min-w-0 truncate">{title}</span>
        <span className="shrink-0">{name}</span>
        <Button
          onClick={() => onOpenCanvas(text)}
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto shrink-0 rounded-lg text-xs underline underline-offset-2"
          aria-label={t("View {name}", { name: `${title}, ${name}` })}
        >
          {t("View")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex w-full items-center gap-3 rounded-xl border border-quill-border-2 bg-quill-surface px-4 py-3">
      <DocumentTextIcon className="h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-quill-text">{title}</span>
      <span className="shrink-0 text-xs text-quill-muted">
        {version === undefined ? (
          kind
        ) : (
          <>
            <span className="max-md:hidden">{kind} · </span>
            {t("Version {n}", { n: version })}
          </>
        )}
      </span>
      {onOpenCanvas && (
        <Button
          onClick={() => onOpenCanvas(text)}
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 rounded-lg"
          aria-label={t("Open this artifact")}
        >
          {t("Open")}
        </Button>
      )}
    </div>
  );
}

function PlainAnswer({ text }: { text: string }) {
  if (hasMarkdownSyntax(text)) return <MarkdownText text={text} boxPages />;
  return <p className="text-[15px] leading-[1.65] whitespace-pre-wrap wrap-break-word">{text}</p>;
}

/** The text of an answer. The notices at its end stay out of the box of a page, also of one that was cut. */
function AnswerBody({ text }: { text: string }) {
  const answerText = useAnswerText();
  if (!holdsPageCode(text)) return <PlainAnswer text={answerText(text)} />;

  const [answer, notices] = splitNotices(text);
  const [page, after] = isPageCode(answer) ? splitPage(answer) : ["", answer];
  return (
    <>
      {page && <CodeBlock lang="html" code={page} isBox />}
      {[after, ...notices].filter(Boolean).map((part, i) => (
        <PlainAnswer key={i} text={answerText(part)} />
      ))}
    </>
  );
}

/** In place of the code of a creation while it is written: the same card, before it can be opened. */
function UnfinishedCreation({ text }: { text: string }) {
  const t = useT();
  const title = unfinishedTitle(text);
  return (
    <div role="status" className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-quill-border-2 bg-quill-surface px-4 py-3">
      <ArrowPathIcon className="h-4.5 w-4.5 shrink-0 animate-spin text-quill-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-quill-text">{title ?? t("Building...")}</span>
      {title && <span className="shrink-0 text-xs text-quill-muted">{t("Building...")}</span>}
    </div>
  );
}

// Touch screens have no hover: keep the response actions visible there and only
// reveal them on hover or focus for a mouse or trackpad (pointer: fine).
export const CONTEXTUAL_ACTIONS_VISIBILITY_CLASS =
  "opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100";

function SpeakerLabel({ isUser }: { isUser: boolean }) {
  const t = useT();
  return isUser ? <span className="sr-only">{t("You")}</span> : <NirloWordmark height={16} />;
}

export const RealMessageBubble = memo(function RealMessageBubble({
  message,
  onOpenCanvasFromMessage,
  version,
  isOldVersion,
  onRegenerate,
  onContinue,
  layoutMode = "workspace",
  showAssistantAvatar = false,
  assistantBubbles = false,
  contextualActions = true,
  compact = false,
  isStreaming = false,
  buildProgress = null,
  onToolApprovalResponse,
  onReport,
  signedIn = false,
}: {
  message: UIMessage;
  onOpenCanvasFromMessage?: (content: string, messageId: string) => void;
  /** The version its creation is at in this answer, from 1. Not set for a creation with one version. */
  version?: number;
  /** A newer version follows: the card gives way to one line. */
  isOldVersion?: boolean;
  onRegenerate?: () => void;
  /** Set on the latest assistant message only: asks for the rest of a cut answer. */
  onContinue?: () => void;
  layoutMode?: ConversationLayoutMode;
  showAssistantAvatar?: boolean;
  assistantBubbles?: boolean;
  contextualActions?: boolean;
  compact?: boolean;
  isStreaming?: boolean;
  /** Set on the answer being written only: the steps of its creation, shown until its text arrives. */
  buildProgress?: BuildProgress | null;
  /** Set on the latest assistant message only: answers its tool approval requests. */
  onToolApprovalResponse?: ToolApprovalResponder;
  /** Reports the answer. Without it, there is no report button. */
  onReport?: SendReport;
  /** The report window says that the account id is sent. */
  signedIn?: boolean;
}) {
  const t = useT();
  const [reporting, setReporting] = useState(false);
  const systemText = useSystemText();
  const [copied, setCopied] = useState(false);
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
  const useWorkspaceStyle = layoutMode === "workspace";
  const hideAssistantAvatar = isAssistant && useWorkspaceStyle && !showAssistantAvatar;
  const hideUserAvatar = isUser && useWorkspaceStyle;
  const showSpeakerLabel = useWorkspaceStyle;
  const showAssistantBubble = !isAssistant || !useWorkspaceStyle || assistantBubbles;
  const showResponseActions = canReact && !isStreaming;

  const handleCopy = async () => {
    if (!assistantPlainText) return;
    // Part by part, as on screen: the text next to a creation is copied too.
    const shown = parts.map((part) => (part.type === "text" ? { ...part, text: answerToCopy(part.text) } : part));
    if (await copyText(extractTextFromMessageParts(shown as unknown[]))) {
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

      const isUnfinished = isStreaming && isAssistant && isCreationUnfinished(text);
      const hasArtifact = !isUser && !isUnfinished && Boolean(parseBuilderArtifact(text));

      const node = isUser ? (
        <div
          key={i}
          className="max-w-full wrap-anywhere px-4 py-3 rounded-2xl rounded-tr-sm bg-quill-surface-2 border border-quill-border-2 text-quill-text text-[15px] leading-[1.65]"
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
          {isUnfinished ? (
            <UnfinishedCreation text={text} />
          ) : hasArtifact ? (
            <ArtifactSummary
              text={text}
              version={version}
              isOldVersion={isOldVersion}
              onOpenCanvas={onOpenCanvasFromMessage && ((content) => onOpenCanvasFromMessage(content, message.id))}
            />
          ) : !isStreaming && isUnreadableCreation(text) ? (
            <div className="w-full rounded-xl border border-quill-border-2 bg-quill-surface px-4 py-3">
              <p className="text-sm font-semibold text-quill-text">{t("Builder artifact could not be parsed")}</p>
              <p className="mt-1 text-xs text-quill-muted">{t("Ask Nirlo to build it again.")}</p>
            </div>
          ) : (
            <AnswerBody text={text} />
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
      // Read for the answer, and not saved: there is nothing to open.
      if (!filePart.url) {
        return {
          kind: "file" as const,
          node: (
            <span
              key={i}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-quill-border border border-quill-border-2 text-xs text-quill-muted"
            >
              <PaperClipIcon className="h-3.25 w-3.25" aria-hidden="true" />
              <span className="max-w-40 truncate">{filePart.filename ?? t("Attached file")}</span>
            </span>
          ),
        };
      }
      if (filePart.mediaType.startsWith("image/")) {
        return {
          kind: "file" as const,
          node: (
            <div key={i} className="rounded-xl overflow-hidden border border-quill-border max-w-70">
              <Image
                src={filePart.url}
                alt={filePart.filename ?? t("Attached image")}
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
            title={t("Open attachment")}
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-quill-border border border-quill-border-2 text-xs text-quill-muted"
          >
            <PaperClipIcon className="h-3.25 w-3.25 text-quill-accent" aria-hidden="true" />
            <span className="max-w-40 truncate">{filePart.filename ?? t("Attached file")}</span>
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
        normalizeVisibleText(toolPart.toolName) || normalizeVisibleText(part.type.replace(/^tool-/, "")) || t("Tool");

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
      const fallbackText = systemText(resolveAssistantFallbackText(assistantPlainText, isStreaming));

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
              <SpeakerLabel isUser={isUser} />
            )}
            <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text w-full">
              {isStreaming && buildProgress ? <BuildSteps progress={buildProgress} /> : <MarkdownText text={fallbackText} />}
            </div>
          </div>
        </div>
      );
    }

    return null;
  }

  if (isAssistant && !hasPrimaryAssistantContent) {
    const fallbackText = systemText(resolveAssistantFallbackText(assistantPlainText, isStreaming));

    return (
      <div className="group flex items-start gap-3 animate-fade-in">
        {!hideAssistantAvatar && (
          <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
            <QuillLogo size={16} />
          </div>
        )}
        <div className="flex min-w-0 max-w-[min(100%,52rem)] flex-col gap-2 items-start">
          {showSpeakerLabel && (
            <SpeakerLabel isUser={isUser} />
          )}
          <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text w-full">
            {isStreaming && buildProgress ? <BuildSteps progress={buildProgress} /> : <MarkdownText text={fallbackText} />}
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
      ) : null}

      {/* Content */}
      <div
        className={`flex min-w-0 max-w-[min(100%,52rem)] flex-col ${compact ? "gap-1" : "gap-2"} ${
          isUser ? "items-end" : "flex-1 items-start"
        }`}
      >
        {showSpeakerLabel && (
          <SpeakerLabel isUser={isUser} />
        )}
        {reasoningParts}
        {primaryParts}
        {showResponseActions && (
          <div
            className={`relative mt-1 transition-opacity ${
              contextualActions ? CONTEXTUAL_ACTIONS_VISIBILITY_CLASS : "opacity-100"
            }`}
          >
            <MessageActions className="-ml-2 gap-px sm:gap-0.5">
              {/* Regenerate */}
              {onRegenerate && (
                <MessageAction
                  tooltip={t("Regenerate response")}
                  label={t("Regenerate response")}
                  onClick={onRegenerate}
                  className={`${actionButtonBaseClass} text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2`}
                >
                  <ArrowPathIcon className={actionIconClass} aria-hidden="true" />
                </MessageAction>
              )}
              {/* Copy */}
              <MessageAction
                tooltip={copied ? t("Copied!") : t("Copy")}
                label={t("Copy assistant message")}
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
              {/* Report */}
              {onReport && (
                <MessageAction
                  tooltip={t("Report this answer")}
                  label={t("Report this answer")}
                  onClick={() => setReporting(true)}
                  className={`${actionButtonBaseClass} text-quill-muted hover:border-quill-border hover:text-quill-text hover:bg-quill-surface-2`}
                >
                  <FlagIcon className={actionIconClass} aria-hidden="true" />
                </MessageAction>
              )}
            </MessageActions>
            {reporting && onReport && (
              <ReportAnswerDialog
                signedIn={signedIn}
                onSend={(reason, shownSignedIn) => onReport(assistantPlainText, reason, shownSignedIn)}
                onClose={() => setReporting(false)}
              />
            )}
            {copied && (
              <span
                className="absolute -top-7 right-2 rounded-md border border-[rgba(52,211,153,0.25)] bg-quill-glow-green-10 px-2 py-0.5 text-[10px] font-medium text-quill-green whitespace-nowrap pointer-events-none"
                aria-live="polite"
              >
                {t("Copied!")}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

RealMessageBubble.displayName = "RealMessageBubble";
