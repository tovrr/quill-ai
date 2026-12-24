"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { useT } from "@/components/LocaleProvider";
import { tableToTsv, type MarkdownTable } from "@/lib/ai/markdown-table";
import { copyText } from "@/lib/clipboard";

const ALIGN_CLASS = { left: "text-left", center: "text-center", right: "text-right" } as const;

/** `document`: the Canvas document, which keeps its light colours in both themes. */
const TONE_CLASS = {
  chat: { border: "border-quill-border", head: "bg-quill-surface-2 text-quill-text", cell: "text-quill-text", copy: "text-quill-muted" },
  document: {
    border: "border-quill-code-preview-soft-border",
    head: "bg-quill-code-preview-soft-bg-2 text-quill-code-preview-text",
    cell: "text-quill-code-preview-darker",
    copy: "text-quill-code-preview-darker hover:bg-quill-code-preview-bg hover:text-quill-code-preview-text",
  },
} as const;

/** A Markdown table, in the chat and in the Canvas. `renderCell` renders the inline Markdown of a cell. */
export function MarkdownTableView({
  table,
  renderCell,
  tone = "chat",
}: {
  table: MarkdownTable;
  renderCell: (text: string) => ReactNode;
  tone?: keyof typeof TONE_CLASS;
}) {
  const t = useT();
  const { border, head, cell: cellTone, copy } = TONE_CLASS[tone];
  const alignClass = (c: number) => ALIGN_CLASS[table.align[c] ?? "left"];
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
            tooltip={copied ? t("Copied!") : t("Copy table")}
            label={copied ? t("Copied") : t("Copy table")}
            onClick={handleCopy}
            className={copy}
          >
            {copied ? (
              <CheckIcon className="h-3 w-3 text-quill-green" aria-hidden="true" />
            ) : (
              <ClipboardDocumentIcon className="h-3 w-3" aria-hidden="true" />
            )}
          </MessageAction>
        </MessageActions>
      </div>
      {/* Wide tables scroll sideways in their own box instead of stretching the page on mobile. */}
      <div
        className={`wrap-normal max-w-full overflow-x-auto rounded-xl border ${border}`}
        role="region"
        aria-label={t("Table")}
        tabIndex={0}
      >
        <table className="min-w-full border-collapse text-[13px] leading-snug">
          <thead className={head}>
            <tr>
              {table.header.map((cell, c) => (
                <th
                  key={c}
                  scope="col"
                  className={`border-b ${border} px-3 py-2 font-semibold whitespace-nowrap ${alignClass(c)}`}
                >
                  {renderCell(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r} className={`border-b ${border} last:border-b-0`}>
                {row.map((cell, c) => (
                  <td key={c} className={`px-3 py-2 align-top min-w-24 ${cellTone} ${alignClass(c)}`}>
                    {renderCell(cell)}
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
