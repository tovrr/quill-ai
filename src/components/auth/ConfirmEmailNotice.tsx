"use client";

import { useState } from "react";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import { cn } from "@/lib/utils";

const FAILED = "Something went wrong. Check your connection and try again.";

/** Shown while the free trial waits for the address to be confirmed. */
export function ConfirmEmailNotice({ email, className }: { email: string; className?: string }) {
  const t = useT();
  const systemText = useSystemText();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const send = async () => {
    setState("sending");
    setError("");
    const { error: refused } = await authClient
      .sendVerificationEmail({ email })
      .catch(() => ({ error: { message: FAILED, code: undefined } }));
    if (refused?.code === "EMAIL_ALREADY_VERIFIED") {
      // Confirmed in another tab: the page then shows the trial.
      window.location.reload();
      return;
    }
    if (refused) setError(refused.message ?? FAILED);
    setState(refused ? "idle" : "sent");
  };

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
          : t("Confirm your email address to start your free Pro trial. Open the link we send to {email}.", { email })}
        {error && <span className="mt-1 block text-xs text-quill-red">{systemText(error)}</span>}
      </p>
      {state !== "sent" && (
        <Button type="button" variant="outline" onClick={send} disabled={state === "sending"} className="h-10 shrink-0 rounded-xl">
          {state === "sending" ? t("Sending…") : t("Send the link again")}
        </Button>
      )}
    </div>
  );
}
