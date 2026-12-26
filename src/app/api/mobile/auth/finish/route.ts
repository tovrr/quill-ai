import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import {
  MOBILE_AUTH_MAX_AGE_SECONDS,
  MOBILE_AUTH_STATE_COOKIE,
  buildMobileAppLinkPath,
  decodeStateCookie,
  mobileAuthError,
} from "@/lib/mobile-auth";
import { mobileAuthPage } from "@/lib/mobile-auth-page";
import { sealMobileAuthCode } from "@/lib/mobile-auth-seal";

/**
 * Step 4 of the Android sign-in (see src/lib/mobile-auth.ts). Google or GitHub and better-auth
 * have signed the user in *in the system browser*; this page mints a one-time token for that
 * session, seals it with the app's PKCE challenge into a code, and redirects the browser to the
 * App Link `/app/auth/callback` on this host with the code and the app's state. Android hands
 * that link to the app when it has verified the app for this domain; otherwise the fallback page
 * at that address opens the app through the custom scheme. The token never leaves the server.
 */
export async function GET(req: NextRequest) {
  const kept = decodeStateCookie(req.cookies.get(MOBILE_AUTH_STATE_COOKIE)?.value);
  if (!kept) {
    return mobileAuthPage({
      title: "This sign-in has expired",
      body: "Go back to the Nirlo app and try to sign in again.",
      status: 400,
    });
  }

  const { state, challenge } = kept;
  let appLink: string;
  if (req.nextUrl.searchParams.has("error")) {
    appLink = buildMobileAppLinkPath({ state, error: mobileAuthError(req.nextUrl.searchParams.get("error")) });
  } else {
    try {
      // Only a session this sign-in just created: a social sign-in through better-auth always
      // makes a new session, so an older one means Chrome was already signed in and this page
      // was reached without going through the provider. It is not handed to the app.
      if (!(await hasFreshSession(req))) throw new Error("stale_session");
      const result = (await auth.api.generateOneTimeToken({ headers: req.headers })) as { token?: unknown };
      appLink =
        typeof result?.token === "string"
          ? buildMobileAppLinkPath({ state, code: sealMobileAuthCode(result.token, challenge) })
          : buildMobileAppLinkPath({ state, error: "no_session" });
    } catch (error) {
      console.error("[mobile-auth] finish failed:", error instanceof Error ? error.name : "unknown");
      appLink = buildMobileAppLinkPath({ state, error: "no_session" });
    }
  }

  // A redirect, not a page: Android opens a verified App Link on a navigation that started from
  // the user's tap at the provider, and a redirect keeps that navigation going.
  // The Location is relative, so the browser stays on the host it already uses (no host header
  // to trust here).
  const res = new NextResponse(null, {
    status: 303,
    headers: { Location: appLink, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  // One use: the state cookie goes as soon as the browser hands over.
  res.cookies.set(MOBILE_AUTH_STATE_COOKIE, "", { path: "/api/mobile/auth", maxAge: 0 });
  return res;
}

async function hasFreshSession(req: NextRequest): Promise<boolean> {
  const data = (await auth.api.getSession({ headers: req.headers })) as {
    session?: { createdAt?: Date | string };
  } | null;
  const createdAt = data?.session?.createdAt ? new Date(data.session.createdAt).getTime() : NaN;
  const age = Date.now() - createdAt;
  return Number.isFinite(age) && age >= -60_000 && age <= MOBILE_AUTH_MAX_AGE_SECONDS * 1000;
}
