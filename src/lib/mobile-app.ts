/** The Android app (mobile/, Capacitor) appends this to the WebView user agent. */
export const ANDROID_APP_USER_AGENT = "QuillAndroid/";

/**
 * In the Android app the page asks for `viewport-fit=auto`, so the WebView stays between the
 * status bar and the navigation bar instead of drawing under them (most headers do not pad for
 * `env(safe-area-inset-top)`). Browsers and the iOS home-screen app keep `cover`.
 */
export function viewportFitFor(userAgent: string | null): "auto" | "cover" {
  return userAgent?.includes(ANDROID_APP_USER_AGENT) ? "auto" : "cover";
}

/** Google Play forbids purchases, and links that lead to one, outside its own billing system. */
export function isAndroidApp(userAgent: string | null): boolean {
  return Boolean(userAgent?.includes(ANDROID_APP_USER_AGENT));
}

/** The price pages, which the Android app never opens (src/proxy.ts). */
export function isPricePage(pathname: string): boolean {
  return pathname === "/pricing" || pathname === "/fr/pricing";
}
