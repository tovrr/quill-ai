"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { githubErrorPath } from "@/lib/auth/social-sign-in";
import { listenForNativeSignIn } from "@/lib/mobile-auth-client";

/**
 * Mounted once in the root layout. In a browser it does nothing; in the Android app it finishes
 * a Google or GitHub sign-in started in the system browser (src/lib/mobile-auth.ts).
 */
export function NativeSignInListener() {
  const router = useRouter();
  useEffect(
    () =>
      listenForNativeSignIn((outcome) => {
        // A full load after sign-in, so every part of the page reads the new session cookie.
        if (outcome.kind === "signed-in") window.location.assign(outcome.returnPath);
        else if (outcome.kind === "failed" && outcome.provider === "github") {
          router.replace(githubErrorPath(outcome.returnPath, outcome.reason));
        } else router.replace("/login?error=google_app");
      }),
    [router],
  );
  return null;
}
