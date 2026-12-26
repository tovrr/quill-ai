"use client";

import { useState } from "react";
import { WebsiteOnly } from "@/components/AndroidApp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteAccount } from "@/lib/account/delete-account";
import { DELETE_CONFIRMATION, type DeletionProblem } from "@/lib/account/deletion-messages";
import { signOutToLogin } from "@/lib/auth/sign-out";
import { useLocale, useT } from "@/components/LocaleProvider";

export function DeletionProblemNotice({ problem }: { problem: DeletionProblem }) {
  const t = useT();
  return (
    <div role="alert" className="space-y-2 text-xs text-quill-text">
      <p>{t(problem.text)}</p>
      {problem.action === "billing" && (
        // A plain link: this route redirects to Stripe.
        <WebsiteOnly inApp={<p>{t("Manage your subscription on the Nirlo website.")}</p>}>
          <a href="/api/stripe/portal" className="inline-block underline underline-offset-2">
            {t("Manage subscription")}
          </a>
        </WebsiteOnly>
      )}
      {problem.action === "sign-in" && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => void signOutToLogin()}
          className="h-auto p-0 text-xs font-normal underline underline-offset-2 hover:bg-transparent"
        >
          {t("Sign in again")}
        </Button>
      )}
    </div>
  );
}

export function DeleteAccount({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(initiallyOpen);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DeletionProblem | null>(null);

  if (!open) {
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {t("Delete account")}
      </Button>
    );
  }

  const cancel = () => {
    setOpen(false);
    setTyped("");
    setProblem(null);
  };

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    setProblem(await deleteAccount(locale));
    setBusy(false);
  };

  return (
    <form
      className="space-y-3 rounded-xl border border-quill-border bg-quill-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed.trim() === DELETE_CONFIRMATION && !busy) void remove();
      }}
    >
      <p className="text-sm font-semibold text-quill-text">{t("Delete your account?")}</p>
      <p className="text-xs text-quill-muted">
        {t("This permanently deletes your profile, chats, files, images, knowledge base, workflows and connections. It cannot be undone. Stripe keeps the invoices of past payments.")}
      </p>
      <label className="block text-xs text-quill-muted">
        {t("Type {word} to confirm", { word: DELETE_CONFIRMATION })}
        <Input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="mt-1.5"
        />
      </label>
      {problem && <DeletionProblemNotice problem={problem} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={cancel} disabled={busy}>
          {t("Cancel")}
        </Button>
        <Button type="submit" variant="destructive" disabled={busy || typed.trim() !== DELETE_CONFIRMATION}>
          {busy ? t("Deleting…") : t("Delete account")}
        </Button>
      </div>
    </form>
  );
}
