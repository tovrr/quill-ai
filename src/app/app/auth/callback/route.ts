import type { NextRequest } from "next/server";
import { buildMobileAuthCallback, readMobileAuthResult } from "@/lib/mobile-auth";
import { mobileAuthPage } from "@/lib/mobile-auth-page";

/**
 * The Android App Link of the Google sign-in (see src/lib/mobile-auth.ts). When Android has
 * verified the app for this domain, this address opens the app and this route is never reached.
 * When it has not (no fingerprint in assetlinks.json yet, an old app, a browser that keeps the
 * link), the browser lands here and the same state and code go on through the custom scheme.
 * Nothing is checked or used here: the app checks the state and the server checks the code.
 */
export function GET(req: NextRequest) {
  const result = readMobileAuthResult(req.nextUrl.searchParams);
  if (!result) {
    return mobileAuthPage({
      title: "This sign-in link is not valid",
      body: "Go back to the Nirlo app and tap “Continue with Google” again.",
      status: 400,
    });
  }
  return mobileAuthPage({
    title: "Back to Nirlo",
    body: "If the app does not open by itself, tap the button.",
    link: buildMobileAuthCallback(result),
    status: 200,
  });
}
