"use client";

import { useState } from "react";
import Link from "next/link";
import { useLinkToken } from "@/components/auth/use-link-token";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import { linkOutcome } from "@/lib/auth/password-forms";

const LINK = "flex h-11 w-full items-center justify-center rounded-xl bg-quill-accent text-sm font-semibold text-white transition-colors hover:bg-quill-accent-2";

export function ConfirmEmailForm() {
  const token = useLinkToken();
  // A new link starts again from nothing.
  return <ConfirmEmail key={token} token={token} />;
}

/** A button, because some mail services open every link of an email by themselves. */
function ConfirmEmail({ token }: { token: string | null }) {
  const t = useT();
  const systemText = useSystemText();
  const [state, setState] = useState<"idle" | "saving" | "done" | "expired">("idle");
  const [error, setError] = useState("");

  const confirm = async () => {
    if (!token) return;
    setState("saving");
    setError("");
    const { error: refused } = await authClient
      .verifyEmail({ query: { token } })
      .catch(() => ({ error: {} }));
    const outcome = linkOutcome(refused);
    setState(outcome.state);
    setError(outcome.error);
  };

  if (state === "done" || state === "expired") return <ConfirmResult state={state} />;
  if (token === "") return <ConfirmResult state="expired" />;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-quill-text">
        {t("Confirm only if you created this Nirlo account yourself.")}
      </p>
      {error && (
        <p role="alert" className="text-xs text-quill-red bg-[var(--color-quill-red)]/10 border border-[var(--color-quill-red)]/20 rounded-lg px-3 py-2">
          {systemText(error)}
        </p>
      )}
      <Button
        type="button"
        onClick={confirm}
        disabled={!token || state === "saving"}
        className="h-11 w-full rounded-xl bg-quill-accent text-sm font-semibold text-white hover:bg-quill-accent-2"
      >
        {state === "saving" ? t("Saving…") : t("Confirm my address")}
      </Button>
    </div>
  );
}

export function ConfirmResult({ state }: { state: "done" | "expired" }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm text-quill-text">
        {state === "done"
          ? t("Your address is confirmed. If your account has not had its free Pro trial yet, it starts when you open Nirlo.")
          : t("This link is not valid or has expired. Open Nirlo to ask for a new one.")}
      </p>
      <Link href="/agent" className={LINK}>{t("Open Nirlo")}</Link>
    </div>
  );
}
