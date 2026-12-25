/**
 * Google and GitHub sign-in from the Android app (step 2 of the mobile plan in ROADMAP.md).
 *
 * Google refuses sign-in inside a WebView, so the app runs the whole OAuth flow in the system
 * browser and gets the session back through a deep link:
 *
 * 1. The app makes a random `state` and a random `verifier`, keeps both, and opens
 *    `/api/mobile/auth/start?state=…&challenge=SHA-256(verifier)&provider=…` in Chrome (QuillBrowser plugin).
 * 2. `start` keeps state and challenge in a short-lived cookie (in Chrome) and starts the
 *    sign-in of the provider there.
 * 3. The provider returns to better-auth's callback, which signs the user in *in Chrome*, then to
 *    `/api/mobile/auth/finish`.
 * 4. `finish` makes a one-time token for that session (better-auth `one-time-token` plugin,
 *    2 minutes, stored hashed), seals it with the challenge into a `code` only this server can
 *    open (src/lib/mobile-auth-seal.ts), and redirects Chrome to the Android App Link
 *    `https://<our host>/app/auth/callback?state&code`. The one-time token itself never leaves
 *    the server.
 *    - When Android has verified the app for our domain (/.well-known/assetlinks.json), it hands
 *      that link straight to the app, and no other app can claim it.
 *    - Otherwise Chrome opens the page at that address (src/app/app/auth/callback/route.ts),
 *      which passes the same state and code on through the custom scheme
 *      `app.nirlo://auth/callback`, kept as a fallback.
 * 5. The app accepts the link only if it is exactly one of those two addresses and its state is
 *    the one it kept, then sends the code with its verifier to `POST /api/mobile/auth/exchange`
 *    (same origin), which checks the verifier against the sealed challenge before it signs the
 *    WebView in. Another app that catches the custom-scheme link has the code but not the
 *    verifier (PKCE-style), so it cannot use it.
 *
 * This file holds the pure parts, shared by the routes, the app code and the tests.
 */

import type { SocialProvider } from "@/lib/auth/social-sign-in";

export const MOBILE_AUTH_SCHEME = "app.nirlo";
export const MOBILE_AUTH_HOST = "auth";
export const MOBILE_AUTH_PATH = "/callback";
export const MOBILE_AUTH_CALLBACK = `${MOBILE_AUTH_SCHEME}://${MOBILE_AUTH_HOST}${MOBILE_AUTH_PATH}`;
/** Android package name, named by the App Link in AndroidManifest.xml and by assetlinks.json. */
export const ANDROID_PACKAGE_NAME = "app.nirlo";
/** Path of the Android App Link on our own domain (verified through assetlinks.json). */
export const MOBILE_APP_LINK_PATH = "/app/auth/callback";
/** Error values the server may send back to the app; anything else is not passed on. */
export const MOBILE_AUTH_ERRORS = ["google", "no_session", "account_not_linked", "email_not_verified"] as const;

/** What `finish` tells the app when the provider or better-auth refused: "google" covers all the rest. */
export function mobileAuthError(error: string | null): (typeof MOBILE_AUTH_ERRORS)[number] {
  if (error === "email_not_found") return "email_not_verified";
  return error === "account_not_linked" || error === "email_not_verified" ? error : "google";
}

export const MOBILE_AUTH_STATE_COOKIE = "quill_mobile_auth_state";
/** How long a started sign-in stays valid, in Chrome (cookie) and in the app (kept state). */
export const MOBILE_AUTH_MAX_AGE_SECONDS = 10 * 60;
export const MOBILE_AUTH_START_PATH = "/api/mobile/auth/start";
export const MOBILE_AUTH_FINISH_PATH = "/api/mobile/auth/finish";
export const MOBILE_AUTH_EXCHANGE_PATH = "/api/mobile/auth/exchange";
/** sessionStorage key: the launch link already handled, so a page reload does not replay it. */
export const MOBILE_AUTH_LAUNCH_HANDLED_KEY = "quill_mobile_auth_launch_handled";
/** Key under which the app keeps its pending sign-in (localStorage of the WebView). */
export const MOBILE_AUTH_PENDING_KEY = "quill_mobile_auth_pending";

const STATE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{16,512}$/;
/** base64url of a SHA-256 digest (the challenge) or of 32 random bytes (the verifier). */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidMobileAuthState(value: unknown): value is string {
  return typeof value === "string" && STATE_PATTERN.test(value);
}

export function isValidPkceValue(value: unknown): value is string {
  return typeof value === "string" && KEY_PATTERN.test(value);
}

const SAFE_PATH_BASE = "https://quill.invalid";

/**
 * Same-origin path to open after sign-in; anything else falls back to /agent. Control
 * characters and backslashes are refused (a browser drops a tab in `/\t/evil.example` and goes
 * to `//evil.example`), and the path must resolve to our own origin.
 */
export function sanitizeReturnPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(value)) {
    return "/agent";
  }
  let resolved: URL;
  try {
    resolved = new URL(value, SAFE_PATH_BASE);
  } catch {
    return "/agent";
  }
  if (resolved.origin !== SAFE_PATH_BASE) return "/agent";
  if (resolved.pathname === "/login") return "/agent";
  return value;
}

type MobileAuthResult = { state: string; code: string } | { state: string; error: string };

function mobileAuthQuery(params: MobileAuthResult): string {
  const query = new URLSearchParams({ state: params.state });
  if ("code" in params) query.set("code", params.code);
  else query.set("error", params.error);
  return query.toString();
}

/** The custom-scheme return link (fallback when the App Link is not verified). */
export function buildMobileAuthCallback(params: MobileAuthResult): string {
  return `${MOBILE_AUTH_CALLBACK}?${mobileAuthQuery(params)}`;
}

/** The App Link, as a path on the host that served the sign-in (it is the app's own host). */
export function buildMobileAppLinkPath(params: MobileAuthResult): string {
  return `${MOBILE_APP_LINK_PATH}?${mobileAuthQuery(params)}`;
}

/**
 * Reads the query of an App Link that reached the browser instead of the app. Only a valid
 * state with either a valid code or a known error, each given once, is passed on.
 */
export function readMobileAuthResult(search: URLSearchParams): MobileAuthResult | null {
  const states = search.getAll("state");
  const codes = search.getAll("code");
  const errors = search.getAll("error");
  if (states.length !== 1 || !isValidMobileAuthState(states[0])) return null;
  if (codes.length === 1 && errors.length === 0 && CODE_PATTERN.test(codes[0])) {
    return { state: states[0], code: codes[0] };
  }
  if (errors.length === 1 && codes.length === 0 && (MOBILE_AUTH_ERRORS as readonly string[]).includes(errors[0])) {
    return { state: states[0], error: errors[0] };
  }
  return null;
}

export type MobileAuthCallback =
  | { ok: true; code: string }
  | { ok: false; reason: "not-our-link" | "no-pending-sign-in" | "state-mismatch" | "sign-in-failed" | "account_not_linked" | "email_not_verified" | "bad-code" };

function isOurCustomSchemeLink(parsed: URL): boolean {
  return (
    parsed.protocol === `${MOBILE_AUTH_SCHEME}:` &&
    parsed.host === MOBILE_AUTH_HOST &&
    parsed.pathname === MOBILE_AUTH_PATH
  );
}

/** The App Link counts only on the app's own https origin (exact host and port). */
function isOurAppLink(parsed: URL, appOrigin: string | null | undefined): boolean {
  if (!appOrigin) return false;
  let own: URL;
  try {
    own = new URL(appOrigin);
  } catch {
    return false;
  }
  return (
    own.protocol === "https:" &&
    parsed.protocol === "https:" &&
    parsed.origin === own.origin &&
    parsed.pathname === MOBILE_APP_LINK_PATH
  );
}

/**
 * Checks a deep link the app received. It is refused unless it is exactly
 * `app.nirlo://auth/callback`, or the App Link `https://<appOrigin>/app/auth/callback` on the
 * app's own origin, and carries the state this app kept for the sign-in it started, so a link
 * from another app or page cannot sign the app into someone else's account.
 */
export function parseMobileAuthCallback(
  url: string,
  expectedState: string | null | undefined,
  appOrigin?: string | null,
): MobileAuthCallback {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "not-our-link" };
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    !(isOurCustomSchemeLink(parsed) || isOurAppLink(parsed, appOrigin))
  ) {
    return { ok: false, reason: "not-our-link" };
  }
  if (!isValidMobileAuthState(expectedState)) return { ok: false, reason: "no-pending-sign-in" };

  const state = parsed.searchParams.getAll("state");
  if (state.length !== 1 || state[0] !== expectedState) return { ok: false, reason: "state-mismatch" };

  const error = parsed.searchParams.get("error");
  if (error === "account_not_linked" || error === "email_not_verified") return { ok: false, reason: error };
  if (error !== null) return { ok: false, reason: "sign-in-failed" };

  const codes = parsed.searchParams.getAll("code");
  if (codes.length !== 1 || !CODE_PATTERN.test(codes[0])) return { ok: false, reason: "bad-code" };
  return { ok: true, code: codes[0] };
}

export function isValidMobileAuthCode(value: unknown): value is string {
  return typeof value === "string" && CODE_PATTERN.test(value);
}

export type PendingMobileSignIn = {
  provider: SocialProvider;
  state: string;
  verifier: string;
  returnPath: string;
  createdAt: number;
};

export function readPendingMobileSignIn(raw: string | null, now: number): PendingMobileSignIn | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingMobileSignIn>;
    if (
      !isValidMobileAuthState(value.state) ||
      !isValidPkceValue(value.verifier) ||
      typeof value.createdAt !== "number"
    ) {
      return null;
    }
    const age = now - value.createdAt;
    if (age < 0 || age > MOBILE_AUTH_MAX_AGE_SECONDS * 1000) return null;
    return {
      provider: value.provider === "github" ? "github" : "google",
      state: value.state,
      verifier: value.verifier,
      returnPath: sanitizeReturnPath(value.returnPath),
      createdAt: value.createdAt,
    };
  } catch {
    return null;
  }
}

/**
 * Cookie value kept in Chrome by `start`: the app's state and its PKCE challenge. The cookie is
 * not signed, and that is fine only because nothing trusts it for more than this: the state must
 * match what the app kept and the challenge must match the verifier the app holds. Do not read
 * anything else from it as proof.
 */
export function encodeStateCookie(state: string, challenge: string): string {
  return `${state}.${challenge}`;
}

export function decodeStateCookie(value: string | undefined): { state: string; challenge: string } | null {
  if (!value) return null;
  const [state, challenge, ...rest] = value.split(".");
  if (rest.length > 0 || !isValidMobileAuthState(state) || !isValidPkceValue(challenge)) return null;
  return { state, challenge };
}
