"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { GoogleLogo } from "@/components/ui/GoogleLogo";
import { redirectToGoogle } from "@/lib/auth/google-sign-in";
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
  const [isLoading, setIsLoading] = useState(false);

  // Back from Google's page, the browser may restore this one as it was left, still spinning.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsLoading(false);
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    onFailedChange?.(false);

    try {
      if (canUseNativeGoogleSignIn()) {
        // Android app: Google refuses sign-in inside a WebView, so the flow runs in the system
        // browser and comes back through a deep link (src/lib/mobile-auth.ts).
        await startNativeGoogleSignIn(redirectPath);
        setIsLoading(false);
        return;
      }
      // The button keeps spinning until the browser leaves for Google's page.
      await redirectToGoogle(redirectPath);
    } catch (error) {
      // Usually a deploy setting: GOOGLE_CLIENT_ID/SECRET, the redirect URI or the trusted origins.
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("Google sign-in failed:", message);
      setIsLoading(false);
      onFailedChange?.(true);
    }
  };

  return (
    <Button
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
      <span>Continue with Google</span>
    </Button>
  );
}
