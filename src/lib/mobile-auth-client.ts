"use client";

import { githubErrorPath, type SocialProvider } from "@/lib/auth/social-sign-in";
import {
  MOBILE_AUTH_EXCHANGE_PATH,
  MOBILE_AUTH_LAUNCH_HANDLED_KEY,
  MOBILE_AUTH_PENDING_KEY,
  MOBILE_AUTH_START_PATH,
  parseMobileAuthCallback,
  readPendingMobileSignIn,
  sanitizeReturnPath,
  type MobileAuthCallback,
} from "@/lib/mobile-auth";

/**
 * App side of the Android sign-in with Google or GitHub (flow in src/lib/mobile-auth.ts). Everything here is a
 * no-op in a browser: it only acts when the page runs inside the Quill Android app, whose
 * native QuillBrowser plugin (mobile/android, MainActivity) is present.
 */

type PluginListenerHandle = { remove: () => Promise<void> };
type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    QuillBrowser?: { open: (options: { url: string }) => Promise<void> };
    App?: {
      addListener: (
        event: "appUrlOpen",
        cb: (data: { url: string }) => void,
      ) => Promise<PluginListenerHandle> | PluginListenerHandle;
      getLaunchUrl: () => Promise<{ url: string } | undefined> | { url: string } | undefined;
    };
  };
};

function bridge(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  const capacitor = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!capacitor?.isNativePlatform?.() || capacitor.getPlatform?.() !== "android") return null;
  return capacitor;
}

/** True inside the Android app that can run a sign-in in the system browser. */
export function canUseNativeSignIn(): boolean {
  return Boolean(bridge()?.Plugins?.QuillBrowser);
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomValue(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** Starts the sign-in of the provider in the system browser; the app comes back through the deep link. */
export async function startNativeSignIn(provider: SocialProvider, returnPath: string): Promise<void> {
  const browser = bridge()?.Plugins?.QuillBrowser;
  if (!browser) throw new Error("Native browser is not available");
  const state = randomValue();
  const verifier = randomValue();
  const challenge = await challengeFor(verifier);
  localStorage.setItem(
    MOBILE_AUTH_PENDING_KEY,
    JSON.stringify({ provider, state, verifier, returnPath: sanitizeReturnPath(returnPath), createdAt: Date.now() }),
  );
  const query = new URLSearchParams({ provider, state, challenge });
  await browser.open({ url: `${window.location.origin}${MOBILE_AUTH_START_PATH}?${query.toString()}` });
}

export type NativeSignInOutcome =
  | { kind: "ignored" }
  | { kind: "signed-in"; returnPath: string }
  | { kind: "failed"; provider: SocialProvider; returnPath: string; reason: Exclude<MobileAuthCallback, { ok: true }>["reason"] | "exchange-failed" };

/**
 * Links that are not answers to the sign-in this app is waiting for: another link, an old or
 * replayed return link (no sign-in pending any more), or one for a different sign-in. They are
 * ignored and do not cancel a sign-in in progress.
 */
const IGNORED_REASONS = new Set(["not-our-link", "no-pending-sign-in", "state-mismatch"]);

/**
 * Opens the page that follows a sign-in, always with a full load. After a success, every part of the
 * page reads the new session cookie. After a refusal, /login is often still open, and it reads the
 * error from its address when it loads, also when the same refusal comes twice.
 */
export function openAfterNativeSignIn(
  outcome: Exclude<NativeSignInOutcome, { kind: "ignored" }>,
  location: Pick<Location, "assign">,
): void {
  if (outcome.kind === "signed-in") location.assign(outcome.returnPath);
  else if (outcome.provider === "github") location.assign(githubErrorPath(outcome.returnPath, outcome.reason));
  else location.assign("/login?error=google_app");
}

/** Handles one deep link: checks it against the pending sign-in, then trades the code. */
export async function completeNativeSignIn(url: string): Promise<NativeSignInOutcome> {
  const pending = readPendingMobileSignIn(localStorage.getItem(MOBILE_AUTH_PENDING_KEY), Date.now());
  const result = parseMobileAuthCallback(url, pending?.state, window.location.origin);
  if (!result.ok && IGNORED_REASONS.has(result.reason)) return { kind: "ignored" };
  // From here the link answers our pending sign-in: it is used up whatever happens next.
  localStorage.removeItem(MOBILE_AUTH_PENDING_KEY);
  if (!pending) return { kind: "ignored" };
  const failed = { kind: "failed", provider: pending.provider, returnPath: pending.returnPath } as const;
  if (!result.ok) return { ...failed, reason: result.reason };

  const response = await fetch(MOBILE_AUTH_EXCHANGE_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: result.code, verifier: pending.verifier }),
  }).catch(() => null);
  if (!response?.ok) return { ...failed, reason: "exchange-failed" };
  return { kind: "signed-in", returnPath: pending.returnPath };
}

/** The launch link stays the same for the life of the activity: handle it once per page session. */
function launchUrlAlreadyHandled(url: string): boolean {
  try {
    if (sessionStorage.getItem(MOBILE_AUTH_LAUNCH_HANDLED_KEY) === url) return true;
    sessionStorage.setItem(MOBILE_AUTH_LAUNCH_HANDLED_KEY, url);
  } catch {
    // No sessionStorage: the pending sign-in is gone after one use, so a replay is ignored anyway.
  }
  return false;
}

/**
 * A failed bridge call must never take the page down, but it must stay visible: without this
 * warning the launch crash fixed in #163 could only be found with a special diagnostic build.
 */
function warnBridge(step: string): (error: unknown) => void {
  return (error) => {
    console.warn(`[quill-app] native sign-in: ${step} failed`, error);
  };
}

/** Listens for the deep link (app running) and checks the launch link (app started by it). */
export function listenForNativeSignIn(
  onOutcome: (outcome: Exclude<NativeSignInOutcome, { kind: "ignored" }>) => void,
): () => void {
  const app = bridge()?.Plugins?.App;
  if (!app || !bridge()?.Plugins?.QuillBrowser) return () => {};
  let handle: PluginListenerHandle | undefined;
  let stopped = false;
  const handleUrl = (url: string) => {
    void completeNativeSignIn(url)
      .then((outcome) => {
        if (!stopped && outcome.kind !== "ignored") onOutcome(outcome);
      })
      .catch(() => {
        if (!stopped) onOutcome({ kind: "failed", provider: "google", returnPath: "/agent", reason: "exchange-failed" });
      });
  };
  // The native bridge does not always hand back a Promise (on a real phone addListener returns
  // the handle itself), and a throw here runs inside a React effect, where it takes the whole page
  // down. So every bridge call is wrapped: sign-in may fail, the page never does.
  void Promise.resolve()
    .then(() => app.addListener("appUrlOpen", (data) => handleUrl(data.url)))
    .then((h) => {
      if (stopped) void h?.remove?.();
      else handle = h;
    })
    .catch(warnBridge("appUrlOpen listener"));
  void Promise.resolve()
    .then(() => app.getLaunchUrl())
    .then((launch) => {
      if (launch?.url && !launchUrlAlreadyHandled(launch.url)) handleUrl(launch.url);
    })
    .catch(warnBridge("launch URL"));
  return () => {
    stopped = true;
    void Promise.resolve()
      .then(() => handle?.remove?.())
      .catch(warnBridge("listener removal"));
  };
}
