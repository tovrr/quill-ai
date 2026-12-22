"use client";

import { useState } from "react";
import { CheckIcon, ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";

/** Copies the address of the open chat, like the same action in the sidebar. */
export function CopyShareLink({ chatId }: { chatId: string }) {
  const [copied, setCopied] = useState(false);
  const label = copied ? "Share link copied" : "Copy share link";

  const handleCopy = async () => {
    if (!(await copyText(`${window.location.origin}/share/${chatId}`))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => void handleCopy()}
      aria-label={label}
      title={label}
      className="hidden size-9 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text md:inline-flex"
    >
      {copied ? (
        <CheckIcon className="h-4.5 w-4.5" aria-hidden="true" />
      ) : (
        <ShareIcon className="h-4.5 w-4.5" aria-hidden="true" />
      )}
    </Button>
  );
}
