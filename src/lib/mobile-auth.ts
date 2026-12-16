/**
 * Google sign-in from the Android app (step 2 of the mobile plan in ROADMAP.md).
 *
 * Google refuses sign-in inside a WebView, so the app runs the whole OAuth flow in the system
 * browser and gets the session back through a deep link:
 *
 * 1. The app makes a random `state`, keeps it, and opens
 *    `/api/mobile/auth/start?state=…` in Chrome (native QuillBrowser plugin).
 * 2. `start` keeps the state in a short-lived cookie (in Chrome) and starts Google sign-in there.
 * 3. Google returns to better-auth's callback, which signs the user in *in Chrome*, then to
 *    `/api/mobile/auth/finish`.
 * 4. `finish` makes a one-time token for that session (better-auth `one-time-token` plugin,
 *    2 minutes, stored hashed) and sends Chrome to `ai.quill.app://auth/callback?token&state`.
 * 5. The app accepts the link only if it is exactly that address and its state is the one it
 *    kept, then trades the token for a session cookie in the WebView
 *    (`POST /api/auth/one-time-token/verify`, same origin).
 *
 * This file holds the pure parts, shared by the routes, the app code and the tests.
 */

export const MOBILE_AUTH_SCHEME = "ai.quill.app";
export const MOBILE_AUTH_HOST = "auth";
export const MOBILE_AUTH_PATH = "/callback";
export const MOBILE_AUTH_CALLBACK = `${MOBILE_AUTH_SCHEME}://${MOBILE_AUTH_HOST}${MOBILE_AUTH_PATH}`;

export const MOBILE_AUTH_STATE_COOKIE = "quill_mobile_auth_state";
/** How long a started sign-in stays valid, in Chrome (cookie) and in the app (kept state). */
export const MOBILE_AUTH_MAX_AGE_SECONDS = 10 * 60;
export const MOBILE_AUTH_START_PATH = "/api/mobile/auth/start";
export const MOBILE_AUTH_FINISH_PATH = "/api/mobile/auth/finish";
/** Key under which the app keeps its pending sign-in (localStorage of the WebView). */
export const MOBILE_AUTH_PENDING_KEY = "quill_mobile_auth_pending";

const STATE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;
const ERROR_PATTERN = /^[a-z0-9_-]{1,64}$/;

export function isValidMobileAuthState(value: unknown): value is string {
  return typeof value === "string" && STATE_PATTERN.test(value);
}

/** Same-origin path to open after sign-in; anything else falls back to /agent. */
export function sanitizeReturnPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return "/agent";
  }
  if (value === "/login" || value.startsWith("/login?")) return "/agent";
  return value;
}

export function buildMobileAuthCallback(
  params: { state: string; token: string } | { state: string; error: string },
): string {
  const query = new URLSearchParams({ state: params.state });
  if ("token" in params) query.set("token", params.token);
  else query.set("error", params.error);
  return `${MOBILE_AUTH_CALLBACK}?${query.toString()}`;
}

export type MobileAuthCallback =
  | { ok: true; token: string }
  | { ok: false; reason: "not-our-link" | "no-pending-sign-in" | "state-mismatch" | "sign-in-failed" | "bad-token" };

/**
 * Checks a deep link the app received. It is refused unless it is exactly
 * `ai.quill.app://auth/callback` and carries the state this app kept for the sign-in it
 * started, so a link from another app or page cannot sign the app into someone else's account.
 */
export function parseMobileAuthCallback(url: string, expectedState: string | null | undefined): MobileAuthCallback {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "not-our-link" };
  }
  if (
    parsed.protocol !== `${MOBILE_AUTH_SCHEME}:` ||
    parsed.host !== MOBILE_AUTH_HOST ||
    parsed.pathname !== MOBILE_AUTH_PATH ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return { ok: false, reason: "not-our-link" };
  }
  if (!isValidMobileAuthState(expectedState)) return { ok: false, reason: "no-pending-sign-in" };

  const state = parsed.searchParams.getAll("state");
  if (state.length !== 1 || state[0] !== expectedState) return { ok: false, reason: "state-mismatch" };

  const error = parsed.searchParams.get("error");
  if (error !== null) return { ok: false, reason: "sign-in-failed" };

  const tokens = parsed.searchParams.getAll("token");
  if (tokens.length !== 1 || !TOKEN_PATTERN.test(tokens[0])) return { ok: false, reason: "bad-token" };
  return { ok: true, token: tokens[0] };
}

export type PendingMobileSignIn = { state: string; returnPath: string; createdAt: number };

export function readPendingMobileSignIn(raw: string | null, now: number): PendingMobileSignIn | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingMobileSignIn>;
    if (!isValidMobileAuthState(value.state) || typeof value.createdAt !== "number") return null;
    const age = now - value.createdAt;
    if (age < 0 || age > MOBILE_AUTH_MAX_AGE_SECONDS * 1000) return null;
    return { state: value.state, returnPath: sanitizeReturnPath(value.returnPath), createdAt: value.createdAt };
  } catch {
    return null;
  }
}

export function isSafeErrorCode(value: string): boolean {
  return ERROR_PATTERN.test(value);
}
