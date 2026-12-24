import type { ReactNode } from "react";
import { CheckIcon } from "@heroicons/react/24/outline";
import { MarkdownTableView } from "@/components/agent/MarkdownTableView";
import { parseMarkdownTable } from "@/lib/ai/markdown-table";

const INLINE =
  /(`[^`\n]+`|!?\[[^[\]]*\]\((?:[^()\s]|\([^()\s]*\)){1,2048}(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)|\*\*\*(?=\S).+?\*\*\*|\*\*(?=[^\s*])[^*\n]*\*[^*\n]+\*\*\*|\*\*(?=[^\s*]).+?\*\*|(?<![\p{L}\p{N}])__(?=\S).+?__(?![\p{L}\p{N}])|~~(?=\S).+?~~|\*(?=[^\s*]|\*\*[^\s*])(?:[^*\n]|\*\*[^*\n]+\*\*)*(?<=\S)\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])[^_\n]*[^\s_]_(?![\p{L}\p{N}_]))/u;
const LINK = /^(!?)\[([^[\]]*)\]\((\S+?)(?:\s+(?:"[^"]*"|'[^']*'))?\)$/;
/** Images of the conversation. A remote one is only linked: its address could carry data out. */
const OWN_IMAGE = /^\/api\/files\/[\w-]+$/;

function renderInline(text: string): ReactNode[] {
  // The capturing group keeps the marks: odd parts are marked, even ones are plain text.
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;

    if (part.startsWith("`")) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-quill-code-preview-bg text-quill-code-preview-accent text-[12px] font-mono border border-quill-code-preview-border"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    const link = part.match(LINK);
    if (link) {
      const [, image, label, href] = link;
      if (image && OWN_IMAGE.test(href)) {
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={i} src={href} alt={label} className="my-3 max-h-100 max-w-full rounded-xl object-contain" />
        );
      }
      // Only web, e-mail and phone links become clickable; anything else (javascript:, data:…) stays text.
      if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(href)) return image ? label : `${label} (${href})`;
      return (
        <a
          key={i}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-quill-code-preview-accent underline underline-offset-2"
        >
          {image ? label || href : renderInline(label)}
        </a>
      );
    }

    if (part.length > 6 && part.startsWith("***") && part.endsWith("***")) {
      return (
        <strong key={i} className="font-semibold text-quill-code-preview-text">
          <em>{renderInline(part.slice(3, -3))}</em>
        </strong>
      );
    }
    if ((part.startsWith("**") && part.endsWith("**")) || part.startsWith("__")) {
      return (
        <strong key={i} className="font-semibold text-quill-code-preview-text">
          {renderInline(part.slice(2, -2))}
        </strong>
      );
    }
    if (part.startsWith("~~")) return <del key={i}>{renderInline(part.slice(2, -2))}</del>;
    return <em key={i}>{renderInline(part.slice(1, -1))}</em>;
  });
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^`]*)$/;
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

const HEADING_CLASS = [
  "text-2xl font-bold text-quill-code-preview-text mt-6 mb-2 leading-tight",
  "text-lg font-bold text-quill-code-preview-text mt-5 mb-1.5",
  "text-base font-semibold text-quill-code-preview-text-2 mt-4 mb-1",
  "text-sm font-semibold text-quill-code-preview-text-2 mt-3 mb-1",
];

/** Columns before the text, a tab counting for four. */
const indentOf = (space: string) => space.replace(/\t/g, "    ").length;

/** A Markdown document in the Canvas, which keeps its light colours in both themes. */
export function CanvasDocument({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const elements: ReactNode[] = [];
  // The indents of the lists around the current line: a deeper one opens a sub-list.
  let listIndents: number[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const key = i;

    const fence = line.match(FENCE);
    if (fence) {
      const [, indent, mark, lang] = fence;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i].trim().startsWith(mark) && /^[`~]+$/.test(lines[i].trim()))) {
        // A block inside a list item is indented with it.
        codeLines.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i].trimStart());
        i++;
      }
      i++;
      elements.push(
        <div key={key} className="my-4 rounded-xl overflow-hidden border border-quill-code-preview-soft-border">
          {lang.trim() && (
            <div className="px-3 py-1.5 bg-quill-code-preview-soft-bg-2 border-b border-quill-code-preview-soft-border text-[10px] text-quill-accent font-mono uppercase tracking-wide">
              {lang.trim()}
            </div>
          )}
          <pre className="p-4 bg-quill-code-preview-soft-bg overflow-x-auto wrap-normal text-[12px] font-mono text-quill-code-preview-darker leading-relaxed">
            <code>{codeLines.join("\n")}</code>
          </pre>
        </div>,
      );
      continue;
    }

    const table = parseMarkdownTable(lines, i);
    if (table) {
      elements.push(<MarkdownTableView key={key} table={table} renderCell={renderInline} tone="document" />);
      i = table.end;
      listIndents = [];
      continue;
    }

    i++;

    if (line.trim() === "" || RULE.test(line)) {
      elements.push(<div key={key} className="h-3" />);
      continue;
    }

    const item = line.match(LIST_ITEM);
    if (item) {
      const [, space, number, box, content] = item;
      const indent = indentOf(space);
      listIndents = [...listIndents.filter((open) => open < indent), indent];
      const depth = Math.min(listIndents.length - 1, 5);
      elements.push(
        <div key={key} className="flex gap-2.5 py-0.5" style={{ paddingLeft: `${0.5 + depth * 1.25}rem` }}>
          {box !== undefined ? (
            <span
              role="checkbox"
              aria-checked={box !== " "}
              aria-disabled="true"
              className="mt-1 flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border border-quill-code-preview-muted text-quill-code-preview-darker"
            >
              {box !== " " && <CheckIcon className="size-3" aria-hidden="true" />}
            </span>
          ) : number ? (
            <span className="text-quill-accent shrink-0 tabular-nums text-sm font-medium">{number}.</span>
          ) : (
            <span className="text-quill-accent mt-1 shrink-0 text-xs">{depth === 0 ? "●" : "○"}</span>
          )}
          <span className="min-w-0 text-quill-code-preview-darker text-sm leading-relaxed">{renderInline(content)}</span>
        </div>,
      );
      continue;
    }
    if (!/^\s/.test(line)) listIndents = [];

    const heading = line.match(HEADING);
    if (heading) {
      const level = heading[1].length;
      const Heading = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      elements.push(
        <Heading key={key} className={HEADING_CLASS[Math.min(level, HEADING_CLASS.length) - 1]}>
          {renderInline(heading[2])}
        </Heading>,
      );
    } else if (/^>\s?/.test(line)) {
      elements.push(
        <blockquote key={key} className="pl-4 border-l-4 border-quill-accent text-quill-code-preview-darker italic my-2 py-1">
          {renderInline(line.replace(/^>\s?/, ""))}
        </blockquote>,
      );
    } else {
      elements.push(
        <p key={key} className="text-quill-code-preview-darker text-sm leading-relaxed">
          {renderInline(line)}
        </p>,
      );
    }
  }

  // A long link breaks anywhere, so that it never makes the document wider than the screen.
  return <div className="space-y-1 wrap-anywhere">{elements}</div>;
}
