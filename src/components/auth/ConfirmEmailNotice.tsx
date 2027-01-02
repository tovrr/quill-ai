"use client";

import { useState } from "react";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import { resendOutcome } from "@/lib/auth/password-forms";
import { cn } from "@/lib/utils";

type NoticeState = "idle" | "sending" | "sent";

/** Shown while the free trial waits for the address to be confirmed. */
export function ConfirmEmailNotice({ email, className }: { email: string; className?: string }) {
  const [state, setState] = useState<NoticeState>("idle");
  const [error, setError] = useState("");

  const send = async () => {
    setState("sending");
    setError("");
    const { error: refused } = await authClient.sendVerificationEmail({ email }).catch(() => ({ error: {} }));
    const outcome = resendOutcome(refused);
    if (outcome.state === "confirmed") {
      // The page then shows the trial.
      window.location.reload();
      return;
    }
    setState(outcome.state);
    setError(outcome.error);
  };

  return <NoticeView email={email} state={state} error={error} onSend={send} className={className} />;
}

type NoticeViewProps = { email: string; state: NoticeState; error: string; onSend: () => void; className?: string };

export function NoticeView({ email, state, error, onSend, className }: NoticeViewProps) {
  const t = useT();
  const systemText = useSystemText();
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-quill-border bg-quill-surface px-4 py-3 text-sm text-quill-text",
        className,
      )}
    >
      <p className="min-w-0 flex-1 basis-60 break-words">
        {state === "sent"
          ? t("If nothing arrives at {email} within a few minutes, check your spam folder. You can ask for 3 emails an hour.", { email })
          : t("Confirm your email address to start your free Pro trial, given once per address. Open the link we send to {email}.", { email })}
        {error && <span className="mt-1 block text-xs text-quill-red">{systemText(error)}</span>}
      </p>
      {state !== "sent" && (
        <Button type="button" variant="outline" onClick={onSend} disabled={state === "sending"} className="h-10 shrink-0 rounded-xl">
          {state === "sending" ? t("Sending…") : t("Send the link again")}
        </Button>
      )}
    </div>
  );
}
