"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";

const FAILED = "Something went wrong. Check your connection and try again.";
const DIFFERENT = "The two passwords are different.";
const LINK = "flex h-11 w-full items-center justify-center rounded-xl bg-quill-accent text-sm font-semibold text-white transition-colors hover:bg-quill-accent-2";

/** The token of a link made by `resetLink` (src/lib/auth/password-reset.ts). */
export function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
}

export function ResetPasswordForm() {
  const t = useT();
  const systemText = useSystemText();
  // Null until the browser has read it: the server never sees the fragment.
  const [token, setToken] = useState<string | null>(null);
  const kept = useRef("");
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "done" | "expired">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    const read = () => {
      const found = tokenFromHash(window.location.hash);
      if (found) {
        kept.current = found;
        setToken(found);
        setState("idle");
        // The page view tools can read the whole address, fragment included: leave them none.
        window.history.replaceState(window.history.state, "", window.location.pathname);
      } else if (!kept.current) {
        setState("expired");
      }
    };
    read();
    // A second link opened in the same tab changes only the fragment.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    if (password !== repeated) {
      setError(DIFFERENT);
      return;
    }
    setState("saving");
    setError("");
    const { error: refused } = await authClient
      .resetPassword({ newPassword: password, token })
      .catch(() => ({ error: { message: FAILED, code: undefined } }));
    if (!refused) {
      setState("done");
    } else if (refused.code === "INVALID_TOKEN" || refused.code === "USER_NOT_FOUND") {
      setState("expired");
    } else {
      setError(refused.message ?? FAILED);
      setState("idle");
    }
  };

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-sm text-quill-text">{t("Your password is changed. You can sign in.")}</p>
        <Link href="/login" className={LINK}>{t("Sign in")}</Link>
      </div>
    );
  }

  if (state === "expired") {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-sm text-quill-text">{t("This link has expired or was already used. Ask for a new one.")}</p>
        <Link href="/forgot-password" className={LINK}>{t("Ask for a new link")}</Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-password" className="text-xs font-medium text-quill-muted">{t("New password")}</label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          minLength={8}
          maxLength={128}
          aria-describedby="new-password-hint"
          className="h-11 px-4"
        />
        <p id="new-password-hint" className="text-xs text-quill-muted">
          {t("At least 8 characters. You will be signed out on all your devices.")}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="repeat-password" className="text-xs font-medium text-quill-muted">{t("Repeat the new password")}</label>
        <Input
          id="repeat-password"
          type="password"
          autoComplete="new-password"
          value={repeated}
          onChange={(event) => setRepeated(event.target.value)}
          required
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
        disabled={!token || state === "saving" || !password || !repeated}
        className="h-11 w-full rounded-xl bg-quill-accent text-sm font-semibold text-white hover:bg-quill-accent-2"
      >
        {state === "saving" ? t("Saving…") : t("Save the password")}
      </Button>
    </form>
  );
}
