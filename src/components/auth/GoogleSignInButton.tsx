"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { GoogleLogo } from "@/components/ui/GoogleLogo";
import { onPageRestored, redirectToGoogle, runGoogleSignIn } from "@/lib/auth/google-sign-in";
import { canUseNativeGoogleSignIn, startNativeGoogleSignIn } from "@/lib/mobile-auth-client";
import { ArrowPathIcon } from "@heroicons/react/24/outline";

interface GoogleSignInButtonProps {
  size?: "default" | "sm";
  className?: string;
  redirectPath?: string;
  /** Called with true when a sign-in could not start, with false when a new one is tried. */
  onFailedChange?: (failed: boolean) => void;
}

export function GoogleSignInButton({
  size = "default",
  className,
  redirectPath = "/",
  onFailedChange,
}: GoogleSignInButtonProps) {
  const t = useT();
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => onPageRestored(window, () => setIsLoading(false)), []);

  const handleGoogleSignIn = () =>
    runGoogleSignIn({
      // Android app: Google refuses sign-in inside a WebView, so the flow runs in the system
      // browser and comes back through a deep link (src/lib/mobile-auth.ts).
      start: canUseNativeGoogleSignIn()
        ? () => startNativeGoogleSignIn(redirectPath).then(() => "elsewhere" as const)
        : () => redirectToGoogle(redirectPath).then(() => "leaving" as const),
      setSpinning: setIsLoading,
      onFailedChange,
    });

  // type="button": in the login form, a submit button here would take the Enter key from the e-mail sign-in.
  return (
    <Button
      type="button"
      size={size}
      variant="outline"
      className={`flex items-center gap-2.5 ${className}`}
      onClick={handleGoogleSignIn}
      disabled={isLoading}
    >
      {isLoading ? (
        <ArrowPathIcon className="h-4 w-4 animate-spin" />
      ) : (
        <GoogleLogo className="h-4 w-4 shrink-0" />
      )}
      <span>{t("Continue with Google")}</span>
    </Button>
  );
}
