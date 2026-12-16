import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import {
  MOBILE_AUTH_MAX_AGE_SECONDS,
  MOBILE_AUTH_STATE_COOKIE,
  buildMobileAuthCallback,
  decodeStateCookie,
} from "@/lib/mobile-auth";
import { sealMobileAuthCode } from "@/lib/mobile-auth-seal";

/**
 * Step 4 of the Android Google sign-in (see src/lib/mobile-auth.ts). Google and better-auth
 * have signed the user in *in the system browser*; this page mints a one-time token for that
 * session, seals it with the app's PKCE challenge into a code, and sends the browser back to
 * the app with the code and the app's state. The token itself never leaves the server. No script: a
 * meta refresh opens the app, and the button does the same if the browser asks for a tap.
 */
export async function GET(req: NextRequest) {
  const kept = decodeStateCookie(req.cookies.get(MOBILE_AUTH_STATE_COOKIE)?.value);
  if (!kept) {
    return page({
      title: "This sign-in has expired",
      body: "Go back to the Quill app and tap “Continue with Google” again.",
      status: 400,
    });
  }

  const { state, challenge } = kept;
  let deepLink: string;
  if (req.nextUrl.searchParams.has("error")) {
    deepLink = buildMobileAuthCallback({ state, error: "google" });
  } else {
    try {
      // Only a session this sign-in just created: Google sign-in through better-auth always
      // makes a new session, so an older one means Chrome was already signed in and this page
      // was reached without going through Google. It is not handed to the app.
      if (!(await hasFreshSession(req))) throw new Error("stale_session");
      const result = (await auth.api.generateOneTimeToken({ headers: req.headers })) as { token?: unknown };
      deepLink =
        typeof result?.token === "string"
          ? buildMobileAuthCallback({ state, code: sealMobileAuthCode(result.token, challenge) })
          : buildMobileAuthCallback({ state, error: "no_session" });
    } catch (error) {
      console.error("[mobile-auth] finish failed:", error instanceof Error ? error.name : "unknown");
      deepLink = buildMobileAuthCallback({ state, error: "no_session" });
    }
  }

  const res = page({
    title: "Back to Quill",
    body: "If the app does not open by itself, tap the button.",
    link: deepLink,
    status: 200,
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page({ title, body, link, status }: { title: string; body: string; link?: string; status: number }) {
  const href = link ? escapeHtml(link) : "";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${link ? `<meta http-equiv="refresh" content="0;url=${href}">` : ""}
<meta name="robots" content="noindex"><title>${escapeHtml(title)} — Quill AI</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:Canvas;color:CanvasText;text-align:center;padding:24px;box-sizing:border-box}main{max-width:320px}h1{font-size:1.25rem;margin:0 0 8px}p{margin:0 0 24px;opacity:.75;line-height:1.5}a{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border-radius:12px;border:1px solid currentColor;color:inherit;text-decoration:none}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p>${link ? `<a href="${href}">Open Quill</a>` : ""}</main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // The sign-in code is in the page; keep it out of referrers and frames.
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    },
  });
}
