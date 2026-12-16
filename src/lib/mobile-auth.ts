/**
 * Google sign-in from the Android app (step 2 of the mobile plan in ROADMAP.md).
 *
 * Google refuses sign-in inside a WebView, so the app runs the whole OAuth flow in the system
 * browser and gets the session back through a deep link:
 *
 * 1. The app makes a random `state` and a random `verifier`, keeps both, and opens
 *    `/api/mobile/auth/start?state=…&challenge=SHA-256(verifier)` in Chrome (QuillBrowser plugin).
 * 2. `start` keeps state and challenge in a short-lived cookie (in Chrome) and starts Google
 *    sign-in there.
 * 3. Google returns to better-auth's callback, which signs the user in *in Chrome*, then to
 *    `/api/mobile/auth/finish`.
 * 4. `finish` makes a one-time token for that session (better-auth `one-time-token` plugin,
 *    2 minutes, stored hashed), seals it with the challenge into a `code` only this server can
 *    open (src/lib/mobile-auth-seal.ts), and sends Chrome to
 *    `ai.quill.app://auth/callback?state&code`. The one-time token itself never leaves the server.
 * 5. The app accepts the link only if it is exactly that address and its state is the one it
 *    kept, then sends the code with its verifier to `POST /api/mobile/auth/exchange` (same
 *    origin), which checks the verifier against the sealed challenge before it signs the
 *    WebView in. Another app that catches the link has the code but not the verifier
 *    (PKCE-style), so it cannot use it.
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

export function buildMobileAuthCallback(
  params: { state: string; code: string } | { state: string; error: string },
): string {
  const query = new URLSearchParams({ state: params.state });
  if ("code" in params) query.set("code", params.code);
  else query.set("error", params.error);
  return `${MOBILE_AUTH_CALLBACK}?${query.toString()}`;
}

export type MobileAuthCallback =
  | { ok: true; code: string }
  | { ok: false; reason: "not-our-link" | "no-pending-sign-in" | "state-mismatch" | "sign-in-failed" | "bad-code" };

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

  const codes = parsed.searchParams.getAll("code");
  if (codes.length !== 1 || !CODE_PATTERN.test(codes[0])) return { ok: false, reason: "bad-code" };
  return { ok: true, code: codes[0] };
}

export function isValidMobileAuthCode(value: unknown): value is string {
  return typeof value === "string" && CODE_PATTERN.test(value);
}

export type PendingMobileSignIn = { state: string; verifier: string; returnPath: string; createdAt: number };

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
