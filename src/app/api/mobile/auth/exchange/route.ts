import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import { isValidMobileAuthCode, isValidPkceValue } from "@/lib/mobile-auth";
import { openMobileAuthCode } from "@/lib/mobile-auth-seal";

/**
 * Step 5 of the Android Google sign-in (see src/lib/mobile-auth.ts). Called by the app's WebView
 * (same origin) with the code from the deep link and the verifier it kept. The one-time token is
 * used only when the verifier matches the challenge sealed in the code, so a code caught by
 * another app is worthless. The one-time token is single use, so a code works once.
 *
 * Only the app's own page may call it (same origin, JSON body). Without that check, another site
 * could make a victim's browser post an attacker's code and verifier with a text/plain form, and
 * sign the victim into the attacker's account (login CSRF).
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginJsonRequest(req)) return refused(403);

  let code: unknown;
  let verifier: unknown;
  try {
    ({ code, verifier } = (await req.json()) as { code?: unknown; verifier?: unknown });
  } catch {
    return refused();
  }
  if (!isValidMobileAuthCode(code) || !isValidPkceValue(verifier)) return refused();

  const token = openMobileAuthCode(code, verifier);
  if (!token) return refused();

  let response: Response;
  try {
    response = (await auth.api.verifyOneTimeToken({
      body: { token },
      headers: req.headers,
      asResponse: true,
    })) as Response;
  } catch (error) {
    console.error("[mobile-auth] exchange failed:", error instanceof Error ? error.name : "unknown");
    return refused();
  }
  if (!response.ok) return refused();

  const out = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  for (const cookie of response.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  return out;
}

function refused(status = 400) {
  return NextResponse.json({ ok: false }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * True for a fetch from one of our own pages: a JSON content type (a cross-site form cannot send
 * one), Sec-Fetch-Site "same-origin" when the browser sends it, and an Origin header whose host is
 * the host this request was sent to.
 */
function isSameOriginJsonRequest(req: NextRequest): boolean {
  const contentType = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return false;

  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") return false;

  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.split(",")[0].trim().toLowerCase();
  } catch {
    return false;
  }
}
