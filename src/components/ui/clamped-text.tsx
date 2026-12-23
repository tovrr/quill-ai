"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A text cut to two lines, with a button to read all of it when it is longer than that. */
export function ClampedText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || open) return;
    // Called once on observe, then each time the width changes.
    const observer = new ResizeObserver(() => setIsCut(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);

  return (
    <div className={className}>
      <p ref={ref} className={cn("break-words", open ? "whitespace-pre-wrap" : "line-clamp-2")}>
        {text}
      </p>
      {(isCut || open) && (
        <Button
          type="button"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="-ml-2 h-9 px-2 text-xs text-quill-muted hover:text-quill-text"
        >
          {open ? "Show less" : "Show all"}
        </Button>
      )}
    </div>
  );
}
