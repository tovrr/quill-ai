"use client";

import { DocumentTextIcon } from "@heroicons/react/24/outline";
import { ARTIFACT_KIND_LABELS, MarkdownText, hasMarkdownSyntax } from "@/components/agent/RealMessageBubble";
import type { SharedMessage } from "@/lib/chat/shared-message";
import { useAnswerText, useSharedMediaText, useT } from "@/components/LocaleProvider";

/** The text of a message on the public page of a shared chat, formatted as in the chat. */
export function SharedMessageBody({ message }: { message: SharedMessage }) {
  const t = useT();
  const answerText = useAnswerText();
  const sharedMediaText = useSharedMediaText();
  if (message.kind === "artifact") {
    const kind = t(ARTIFACT_KIND_LABELS[message.type]);
    return (
      <span className="flex items-center gap-3">
        <DocumentTextIcon className="h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1 wrap-break-word font-semibold">{message.title ?? kind}</span>
        {message.title && <span className="shrink-0 text-xs text-quill-muted">{kind}</span>}
      </span>
    );
  }
  const text = sharedMediaText(message.role === "assistant" ? answerText(message.text) : message.text);
  if (message.role === "assistant" && hasMarkdownSyntax(text)) {
    return <MarkdownText text={text} images={false} />;
  }
  return <p className="whitespace-pre-wrap wrap-break-word">{text}</p>;
}
