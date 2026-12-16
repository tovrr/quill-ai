"use client";

import {
  MOBILE_AUTH_PENDING_KEY,
  MOBILE_AUTH_START_PATH,
  parseMobileAuthCallback,
  readPendingMobileSignIn,
  sanitizeReturnPath,
  type MobileAuthCallback,
} from "@/lib/mobile-auth";

/**
 * App side of the Android Google sign-in (flow in src/lib/mobile-auth.ts). Everything here is a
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
      addListener: (event: "appUrlOpen", cb: (data: { url: string }) => void) => Promise<PluginListenerHandle>;
      getLaunchUrl: () => Promise<{ url: string } | undefined>;
    };
  };
};

function bridge(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  const capacitor = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!capacitor?.isNativePlatform?.() || capacitor.getPlatform?.() !== "android") return null;
  return capacitor;
}

/** True inside the Android app that can run Google sign-in in the system browser. */
export function canUseNativeGoogleSignIn(): boolean {
  return Boolean(bridge()?.Plugins?.QuillBrowser);
}

function randomState(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Starts Google sign-in in the system browser; the app comes back through the deep link. */
export async function startNativeGoogleSignIn(returnPath: string): Promise<void> {
  const browser = bridge()?.Plugins?.QuillBrowser;
  if (!browser) throw new Error("Native browser is not available");
  const state = randomState();
  localStorage.setItem(
    MOBILE_AUTH_PENDING_KEY,
    JSON.stringify({ state, returnPath: sanitizeReturnPath(returnPath), createdAt: Date.now() }),
  );
  await browser.open({ url: `${window.location.origin}${MOBILE_AUTH_START_PATH}?state=${encodeURIComponent(state)}` });
}

export type NativeSignInOutcome =
  | { kind: "ignored" }
  | { kind: "signed-in"; returnPath: string }
  | { kind: "failed"; reason: Exclude<MobileAuthCallback, { ok: true }>["reason"] | "exchange-failed" };

/** Handles one deep link: checks it against the pending sign-in, then trades the token. */
export async function completeNativeGoogleSignIn(url: string): Promise<NativeSignInOutcome> {
  const pending = readPendingMobileSignIn(localStorage.getItem(MOBILE_AUTH_PENDING_KEY), Date.now());
  const result = parseMobileAuthCallback(url, pending?.state);
  // Links that are not ours are left alone and do not cancel a sign-in in progress.
  if (!result.ok && result.reason === "not-our-link") return { kind: "ignored" };
  localStorage.removeItem(MOBILE_AUTH_PENDING_KEY);
  if (!result.ok) return { kind: "failed", reason: result.reason };

  const response = await fetch("/api/auth/one-time-token/verify", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: result.token }),
  });
  if (!response.ok) return { kind: "failed", reason: "exchange-failed" };
  return { kind: "signed-in", returnPath: pending?.returnPath ?? "/agent" };
}

/** Listens for the deep link (app running) and checks the launch link (app started by it). */
export function listenForNativeSignIn(onOutcome: (outcome: NativeSignInOutcome) => void): () => void {
  const app = bridge()?.Plugins?.App;
  if (!app || !bridge()?.Plugins?.QuillBrowser) return () => {};
  let handle: PluginListenerHandle | undefined;
  let stopped = false;
  const handle_url = (url: string) => {
    void completeNativeGoogleSignIn(url)
      .then((outcome) => {
        if (!stopped && outcome.kind !== "ignored") onOutcome(outcome);
      })
      .catch(() => {
        if (!stopped) onOutcome({ kind: "failed", reason: "exchange-failed" });
      });
  };
  void app
    .addListener("appUrlOpen", (data) => handle_url(data.url))
    .then((h) => {
      if (stopped) void h.remove();
      else handle = h;
    });
  void app.getLaunchUrl().then((launch) => {
    if (launch?.url) handle_url(launch.url);
  });
  return () => {
    stopped = true;
    void handle?.remove();
  };
}
