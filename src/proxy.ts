import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import crypto from "crypto";
import { ONE_YEAR_IN_SECONDS } from "@/lib/i18n/save-locale";
import { LOCALE_COOKIE } from "@/lib/i18n/translate";
import { isAndroidApp, isPricePage } from "@/lib/mobile-app";
import { isUnlistedPage } from "@/lib/seo/site";

/**
 * Next.js 16 Proxy (replaces deprecated middleware.ts).
 *
 * Responsibilities:
 * 1. Generate a per-request CSP nonce and attach it to the response CSP header
 *    so client-component pages (login, agent, etc.) can hydrate. Without this,
 *    Next.js 16's RSC bootstrap <script> tags are blocked by the strict
 *    `script-src 'self'` policy and the page stays blank.
 * 2. Expose the same nonce to server components via `x-nonce` request header,
 *    so layout.tsx can put it on its own inline <script> tags.
 * 3. Open the app in French for a visitor who arrives on a French page (/fr) and has not chosen a
 *    language yet. A language already chosen always stays.
 *
 * Auth enforcement is intentionally NOT done here (DB calls in Proxy add
 * latency and the Neon adapter isn't Edge-safe). Session-validity checks
 * live in Server Component layouts and route handlers.
 */

function buildCsp(nonce: string, isDev: boolean): string {
  const connectSrc = isDev
    ? "'self' ws: wss: http://localhost:* https://vitals.vercel-insights.com https://*.vercel-insights.com"
    : "'self' wss: https://vitals.vercel-insights.com https://*.vercel-insights.com";

  const scriptSrc = isDev
    ? `script-src 'self' 'nonce-${nonce}' 'unsafe-eval'`
    : `script-src 'self' 'nonce-${nonce}'`;

  const parts = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'", // styles still allow 'unsafe-inline' to avoid layout regressions
    // The one remote host serves the icons of Drive files (src/app/workspace).
    "img-src 'self' data: blob: https://drive-thirdparty.googleusercontent.com",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    // Live Preview (CanvasPanel) frames an E2B sandbox. Its host is "<port>-<random id>.e2b.app",
    // and CSP has no narrower pattern than the wildcard; the iframe's sandbox limits the rest.
    "frame-src 'self' https://*.e2b.app",
    "report-uri /api/csp-report",
  ];

  if (!isDev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function proxy(request: NextRequest) {
  if (isPricePage(request.nextUrl.pathname) && isAndroidApp(request.headers.get("user-agent"))) {
    return NextResponse.redirect(new URL("/agent", request.url));
  }

  const nonce = crypto.randomBytes(16).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const csp = buildCsp(nonce, isDev);

  const { pathname } = request.nextUrl;
  const startsInFrench = (pathname === "/fr" || pathname.startsWith("/fr/")) && !request.cookies.has(LOCALE_COOKIE);
  // Also on the request: the root layout gives the app its texts from this first page on.
  if (startsInFrench) request.cookies.set(LOCALE_COOKIE, "fr");

  // Forward the nonce as a request header so server components (layout.tsx)
  // can read it via `headers()` and put it on their own inline <script> tags.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  if (startsInFrench) {
    // The same cookie as `saveLocale`, which changes it from the page: not httpOnly.
    response.cookies.set(LOCALE_COOKIE, "fr", {
      path: "/",
      maxAge: ONE_YEAR_IN_SECONDS,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
  }
  if (isUnlistedPage(pathname)) response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

// Run on every path that can answer with a page, 404 page included, so the CSP + nonce are applied
// app-wide. Static files are listed by exact name: an unknown name must still get the policy.
// API routes are excluded: they return JSON, also for an unknown path (src/app/api/[[...path]]).
export const config = {
  matcher: [
    "/((?!api(?:/|$)|_next/static/|_next/image(?:/|$)|favicon\\.ico$|favicon\\.svg$|icon-(?:maskable-)?(?:192|512)\\.png$|manifest\\.webmanifest$).*)",
  ],
};
