"use client";

import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import type { Message } from "@/lib/i18n/translate";

/** What each button of the home screen puts in the message box. Nothing is sent. */
export const HOME_SUGGESTIONS = [
  { label: "Compare options", draft: "Compare these options and tell me which one is safest: " },
  { label: "Summarise a document", draft: "Summarise the attached document in five points." },
  { label: "Create a page", draft: "Create a one-page summary about " },
  { label: "Prepare a message", draft: "Write a short, polite message to " },
] as const satisfies readonly { label: Message; draft: Message }[];

/** The title of a chat with no message yet, or the agent it was opened with. */
export function ChatHomeTitle({ agent }: { agent: { name: string; description: string; accent: string } | null }) {
  const t = useT();
  return (
    <div className="mx-auto flex min-h-full max-w-170 flex-col items-center justify-center py-6 text-center md:justify-end md:pb-7">
      <h2
        className="font-[family-name:var(--font-sora)] text-[1.75rem] font-semibold leading-[1.2] tracking-[-0.02em] text-quill-text md:text-[2rem]"
        style={agent ? { color: agent.accent } : undefined}
      >
        {agent ? agent.name : t("What do you need done?")}
      </h2>
      {agent && <p className="mt-3 max-w-xl text-[15px] leading-7 text-quill-muted">{agent.description}</p>}
    </div>
  );
}

export function ChatHomeSuggestions({ onPick }: { onPick: (draft: string) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap justify-center gap-2 px-3 pb-2 md:pt-1">
      {HOME_SUGGESTIONS.map(({ label, draft }) => (
        <Button
          key={label}
          type="button"
          variant="outline"
          onClick={() => onPick(t(draft))}
          className="h-10 rounded-xl border-quill-border-2 bg-transparent px-4 text-sm font-medium text-quill-text hover:bg-quill-surface"
        >
          {t(label)}
        </Button>
      ))}
    </div>
  );
}
