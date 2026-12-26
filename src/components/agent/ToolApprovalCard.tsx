"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Miella } from "@/components/ui/Miella";
import { useT } from "@/components/LocaleProvider";

/** The answer the chat sends back for one approval request (AI SDK `addToolApprovalResponse`). */
export type ToolApprovalResponder = (response: { id: string; approved: boolean; reason?: string }) => void;

const MAX_INPUT_CHARS = 2_000;

function formatInput(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  let text: string;
  try {
    text = typeof input === "string" ? input : JSON.stringify(input, null, 2);
  } catch {
    text = String(input);
  }
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > MAX_INPUT_CHARS ? `${trimmed.slice(0, MAX_INPUT_CHARS)}\n…` : trimmed;
}

/**
 * A tool call that waits for the user. `state` is the tool part's state:
 * `approval-requested` shows the buttons, `approval-responded` the answer while the turn
 * goes on, `output-denied` a refused call. The honey look follows the buttons: a request in an
 * older message can no longer be answered, so it stays plain.
 */
export function ToolApprovalCard({
  toolName,
  state,
  input,
  approvalId,
  approved,
  onRespond,
}: {
  toolName: string;
  state: string;
  input?: unknown;
  approvalId?: string;
  approved?: boolean;
  onRespond?: ToolApprovalResponder;
}) {
  const t = useT();
  const [sent, setSent] = useState<"approved" | "denied" | null>(null);
  const inputText = formatInput(input);
  const waiting = state === "approval-requested" && !sent;
  const canAnswer = waiting && Boolean(onRespond && approvalId);
  const outcome =
    sent ??
    (state === "output-denied" || approved === false ? "denied" : state === "approval-responded" ? "approved" : null);

  const answer = (isApproved: boolean) => {
    if (!onRespond || !approvalId || sent) return;
    setSent(isApproved ? "approved" : "denied");
    onRespond({ id: approvalId, approved: isApproved });
  };

  return (
    <div
      className={`w-full rounded-2xl border px-4 py-3 text-xs animate-fade-in ${
        canAnswer ? "border-quill-honey bg-quill-honey-soft" : "border-quill-border bg-quill-surface-2"
      }`}
      role="group"
      aria-label={t("Approval for {tool}", { tool: toolName })}
    >
      <div className="flex items-center gap-3">
        {canAnswer && <Miella mood="waiting" />}
        <div className="min-w-0">
          <p className="break-words text-[12px] font-semibold text-quill-text">
            {t("Nirlo wants to use")} <span className="font-mono">{toolName}</span>
          </p>
          <p className={`mt-1 text-[11px] leading-relaxed ${canAnswer ? "text-quill-text" : "text-quill-muted"}`}>
            {waiting
              ? t("This tool needs your approval before it runs.")
              : outcome === "denied"
                ? t("You refused this tool call. Nirlo continues without it.")
                : t("You approved this tool call.")}
          </p>
        </div>
      </div>
      {inputText && (
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-quill-border bg-quill-surface px-3 py-2 font-mono text-[11px] text-quill-text">
          {inputText}
        </pre>
      )}
      {canAnswer && (
        <div className="mt-3 flex gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => answer(true)}
            className="bg-quill-text text-quill-bg hover:bg-quill-text/90"
          >
            {t("Approve")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => answer(false)}>
            {t("Deny")}
          </Button>
        </div>
      )}
    </div>
  );
}
