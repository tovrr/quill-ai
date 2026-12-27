"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { losesLayout, plainTextOfMarkdown } from "@/lib/ai/markdown-plain";
import { cn } from "@/lib/utils";

function WholeText({ text }: { text: string }) {
  return <p className="break-words whitespace-pre-wrap">{text}</p>;
}

// Loaded only when a formatted text is opened: the pages that show a clamped text stay light. When
// it cannot be loaded (no network), the text is shown as it is.
const MarkdownText = lazy(() =>
  import("@/components/agent/RealMessageBubble").then(
    (module) => ({ default: module.MarkdownText }),
    () => ({ default: WholeText }),
  ),
);

/** An image of the text is only linked: opening a result loads nothing from another site. */
export function withLinkedImages(text: string): string {
  return text.replace(/!(?=\[[^\]\n]+\]\()/g, "");
}

/** The label of the button under the text; null when the text fits and needs no button. */
export function clampedTextLabel(state: { isCut: boolean; open: boolean }): "Show all" | "Show less" | null {
  if (state.open) return "Show less";
  return state.isCut ? "Show all" : null;
}

/** Whether a clamped element hides some of its text. One pixel of rounding is allowed. */
export function isTextCut(element: { scrollHeight: number; clientHeight: number }): boolean {
  return element.scrollHeight > element.clientHeight + 1;
}

/**
 * A text cut to two lines, with a button to read all of it when it is longer than that. With
 * `markdown`, the two lines are plain text and the whole text is formatted as in the chat.
 */
export function ClampedText({ text, markdown = false, className }: { text: string; markdown?: boolean; className?: string }) {
  const t = useT();
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  const preview = markdown ? plainTextOfMarkdown(text) : text;
  // On its two lines, a list or a table loses its layout: it can be opened even when it fits.
  const label = clampedTextLabel({ isCut: isCut || (markdown && losesLayout(text)), open });

  useEffect(() => {
    const element = ref.current;
    if (!element || open) return;
    // Called once on observe, then each time the width changes.
    const observer = new ResizeObserver(() => setIsCut(isTextCut(element)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);

  return (
    <div className={className}>
      {open && markdown ? (
        <Suspense fallback={<WholeText text={text} />}>
          <MarkdownText text={withLinkedImages(text)} />
        </Suspense>
      ) : (
        <p ref={ref} className={cn("break-words", open ? "whitespace-pre-wrap" : "line-clamp-2")}>
          {preview}
        </p>
      )}
      {label && (
        <Button
          type="button"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="-ml-2 h-9 px-2 text-xs text-quill-muted hover:text-quill-text"
        >
          {t(label)}
        </Button>
      )}
    </div>
  );
}
