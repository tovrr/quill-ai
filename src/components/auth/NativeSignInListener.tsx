"use client";

import { useEffect } from "react";
import { listenForNativeSignIn, openAfterNativeSignIn } from "@/lib/mobile-auth-client";

/**
 * Mounted once in the root layout. In a browser it does nothing; in the Android app it finishes
 * a Google or GitHub sign-in started in the system browser (src/lib/mobile-auth.ts).
 */
export function NativeSignInListener() {
  useEffect(() => listenForNativeSignIn((outcome) => openAfterNativeSignIn(outcome, window.location)), []);
  return null;
}
