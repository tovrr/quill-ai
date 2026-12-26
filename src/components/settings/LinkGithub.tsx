"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { GithubLogo } from "@/components/ui/GithubLogo";
import { LINK_FAILED, redirectToLinkGithub } from "@/lib/auth/link-github";
import { onPageRestored, runSocialSignIn } from "@/lib/auth/social-sign-in";
import type { Message } from "@/lib/i18n/translate";

interface LinkGithubProps {
  linked: boolean;
  /** The Android app opens GitHub in the browser, which does not have the session of the app. */
  inAndroidApp: boolean;
  /** Why the last try was refused. */
  refusal: Message | null;
}

/** Settings > Account: sign in with GitHub too. Not the connection to repositories, under Connections. */
export function LinkGithub({ linked, inAndroidApp, refusal }: LinkGithubProps) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(refusal);

  useEffect(() => onPageRestored(window, () => setBusy(false)), []);

  const link = () =>
    runSocialSignIn({
      provider: "github",
      start: () => redirectToLinkGithub().then(() => "leaving" as const),
      setSpinning: setBusy,
      onFailedChange: (failed) => setProblem(failed ? LINK_FAILED : null),
    });

  return (
    <div>
      <h3 className="text-lg font-semibold mb-2">{t("Sign in with GitHub")}</h3>
      <p className="text-sm text-quill-muted">
        {linked
          ? t("GitHub is linked. You can use it to sign in to Nirlo.")
          : inAndroidApp
            ? t("To link GitHub, open nirlo.app in your browser, then Settings, Account.")
            : t("Link a GitHub account with the same email address, and you can also use it to sign in.")}
      </p>
      {!linked && !inAndroidApp && (
        <Button type="button" variant="outline" className="mt-3" onClick={link} disabled={busy}>
          <GithubLogo className="h-4 w-4" />
          {t("Link GitHub")}
        </Button>
      )}
      {!linked && problem && (
        <p role="alert" className="mt-2 text-sm text-quill-text">
          {t(problem)}
        </p>
      )}
    </div>
  );
}
