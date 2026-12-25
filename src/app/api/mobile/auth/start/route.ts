import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import { isGithubSignInEnabled } from "@/lib/auth/github-sign-in";
import { PROVIDER_NAMES } from "@/lib/auth/social-sign-in";
import {
  MOBILE_AUTH_FINISH_PATH,
  MOBILE_AUTH_MAX_AGE_SECONDS,
  MOBILE_AUTH_STATE_COOKIE,
  encodeStateCookie,
  isValidMobileAuthState,
  isValidPkceValue,
} from "@/lib/mobile-auth";

/**
 * Step 2 of the Android sign-in with Google or GitHub (see src/lib/mobile-auth.ts). Opened by the app in the
 * system browser: keeps the app's state and PKCE challenge in a short-lived cookie and starts the sign-in
 * in the browser, so the whole OAuth flow (and better-auth's own state cookie) stays in one place.
 */
export async function GET(req: NextRequest) {
  const state = req.nextUrl.searchParams.get("state");
  const challenge = req.nextUrl.searchParams.get("challenge");
  // An app page loaded before GitHub sign-in existed sends no provider.
  const provider = req.nextUrl.searchParams.get("provider") ?? "google";
  const known = provider === "google" || (provider === "github" && isGithubSignInEnabled());
  if (!isValidMobileAuthState(state) || !isValidPkceValue(challenge) || !known) {
    return plainText("This sign-in link is not valid. Go back to the Nirlo app and try again.", 400);
  }

  const unavailable = `${PROVIDER_NAMES[provider]} sign-in is not available right now. Go back to the Nirlo app and try again.`;
  let response: Response;
  let url: string | undefined;
  try {
    response = (await auth.api.signInSocial({
      body: {
        provider,
        callbackURL: MOBILE_AUTH_FINISH_PATH,
        errorCallbackURL: MOBILE_AUTH_FINISH_PATH,
        disableRedirect: true,
      },
      headers: req.headers,
      asResponse: true,
    })) as Response;
    const data = (await response.clone().json()) as { url?: unknown };
    url = typeof data.url === "string" ? data.url : undefined;
  } catch (error) {
    console.error("[mobile-auth] start failed:", error instanceof Error ? error.name : "unknown");
    return plainText(unavailable, 502);
  }
  if (!response.ok || !url || !url.startsWith("https://")) {
    return plainText(unavailable, 502);
  }

  const out = NextResponse.redirect(url, 302);
  out.cookies.set(MOBILE_AUTH_STATE_COOKIE, encodeStateCookie(state, challenge), {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/api/mobile/auth",
    maxAge: MOBILE_AUTH_MAX_AGE_SECONDS,
  });
  // better-auth's OAuth state cookies, set in this browser. Appended after cookies.set, which
  // rewrites the Set-Cookie header.
  for (const cookie of response.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  out.headers.set("Cache-Control", "no-store");
  return out;
}

function plainText(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
