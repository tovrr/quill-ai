"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The label of the button under the text; null when the text fits and needs no button. */
export function clampedTextLabel(state: { isCut: boolean; open: boolean }): "Show all" | "Show less" | null {
  if (state.open) return "Show less";
  return state.isCut ? "Show all" : null;
}

/** Whether a clamped element hides some of its text. One pixel of rounding is allowed. */
export function isTextCut(element: { scrollHeight: number; clientHeight: number }): boolean {
  return element.scrollHeight > element.clientHeight + 1;
}

/** A text cut to two lines, with a button to read all of it when it is longer than that. */
export function ClampedText({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  const label = clampedTextLabel({ isCut, open });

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
      <p ref={ref} className={cn("break-words", open ? "whitespace-pre-wrap" : "line-clamp-2")}>
        {text}
      </p>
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
