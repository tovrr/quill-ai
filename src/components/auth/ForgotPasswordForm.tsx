"use client";

import { useState, type FormEvent } from "react";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

const FAILED = "Something went wrong. Check your connection and try again.";

export function ForgotPasswordForm() {
  const t = useT();
  const systemText = useSystemText();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim()) return;
    setState("sending");
    setError("");
    const { error: refused } = await authClient
      .requestPasswordReset({ email: email.trim() })
      .catch(() => ({ error: { message: FAILED, code: undefined } }));
    if (refused) {
      // The browser accepts some addresses that the server refuses ("a@b").
      setError(refused.code === "VALIDATION_ERROR" ? "Invalid email" : (refused.message ?? FAILED));
      setState("idle");
      return;
    }
    setState("sent");
  };

  // The same text whether or not the address has an account.
  if (state === "sent") {
    return (
      <p role="status" className="text-sm text-quill-text">
        {t("If an account uses this address, the email arrives within a few minutes. The link works once, for one hour. If you see nothing, check your spam folder.")}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <p className="text-sm text-quill-muted">
        {t("Enter the email address of your account. We will send you a link to choose a new password.")}
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="reset-email" className="text-xs font-medium text-quill-muted">
          {t("Email address")}
        </label>
        <Input
          id="reset-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          required
          autoFocus
          className="h-11 px-4"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-quill-red bg-[var(--color-quill-red)]/10 border border-[var(--color-quill-red)]/20 rounded-lg px-3 py-2">
          {systemText(error)}
        </p>
      )}
      <Button
        type="submit"
        disabled={state === "sending" || !email.trim()}
        className="h-11 w-full rounded-xl bg-quill-accent text-sm font-semibold text-white hover:bg-quill-accent-2"
      >
        {state === "sending" ? t("Sending…") : t("Send the link")}
      </Button>
    </form>
  );
}
