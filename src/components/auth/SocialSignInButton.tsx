"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { GithubLogo } from "@/components/ui/GithubLogo";
import { GoogleLogo } from "@/components/ui/GoogleLogo";
import { onPageRestored, redirectToProvider, runSocialSignIn, type SocialProvider } from "@/lib/auth/social-sign-in";
import { canUseNativeSignIn, startNativeSignIn } from "@/lib/mobile-auth-client";
import { ArrowPathIcon } from "@heroicons/react/24/outline";

interface SocialSignInButtonProps {
  provider: SocialProvider;
  size?: "default" | "sm";
  className?: string;
  redirectPath?: string;
  /** Called with true when a sign-in could not start, with false when a new one is tried. */
  onFailedChange?: (failed: boolean) => void;
}

export function SocialSignInButton({
  provider,
  size = "default",
  className,
  redirectPath = "/",
  onFailedChange,
}: SocialSignInButtonProps) {
  const t = useT();
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => onPageRestored(window, () => setIsLoading(false)), []);

  const handleSignIn = () =>
    runSocialSignIn({
      provider,
      // Android app: Google refuses sign-in inside a WebView, so both flows run in the system
      // browser and come back through a deep link (src/lib/mobile-auth.ts).
      start: canUseNativeSignIn()
        ? () => startNativeSignIn(provider, redirectPath).then(() => "elsewhere" as const)
        : () => redirectToProvider(provider, redirectPath).then(() => "leaving" as const),
      setSpinning: setIsLoading,
      onFailedChange,
    });

  // type="button": in the login form, a submit button here would take the Enter key from the e-mail sign-in.
  const Logo = provider === "google" ? GoogleLogo : GithubLogo;
  return (
    <Button
      type="button"
      size={size}
      variant="outline"
      className={`flex items-center gap-2.5 ${className}`}
      onClick={handleSignIn}
      disabled={isLoading}
    >
      {isLoading ? (
        <ArrowPathIcon className="h-4 w-4 animate-spin" />
      ) : (
        <Logo className="h-4 w-4 shrink-0" />
      )}
      <span>{provider === "google" ? t("Continue with Google") : t("Continue with GitHub")}</span>
    </Button>
  );
}
