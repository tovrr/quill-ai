import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import { isValidMobileAuthCode, isValidPkceValue } from "@/lib/mobile-auth";
import { openMobileAuthCode } from "@/lib/mobile-auth-seal";

/**
 * Step 5 of the Android Google sign-in (see src/lib/mobile-auth.ts). Called by the app's WebView
 * (same origin) with the code from the deep link and the verifier it kept. The one-time token is
 * used only when the verifier matches the challenge sealed in the code, so a code caught by
 * another app is worthless. The one-time token is single use, so a code works once.
 */
export async function POST(req: NextRequest) {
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

function refused() {
  return NextResponse.json({ ok: false }, { status: 400, headers: { "Cache-Control": "no-store" } });
}
