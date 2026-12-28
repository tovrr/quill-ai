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

/**
 * Server texts about buying a plan, and what the Android app says instead. The ones the server no
 * longer writes stay: they are saved in older conversations.
 */
const UPGRADE_TEXTS: readonly [RegExp, string][] = [
  [/(Monthly usage limit reached\.) Upgrade to Pro .+$/, "$1 It resets on the 1st of next month (UTC)."],
  [/(Daily token limit reached \([^()]*\)\.) Upgrade to Pro .+$/, "$1 Try again tomorrow."],
  [/(Think and Pro are paid modes\.) Upgrade .+$/, "$1"],
  [/Think and Pro are part of the Pro plan, which is not on sale yet\.$/, "Think and Pro are paid modes."],
];
const ERROR_START = /^((I hit an error while responding|Usage limit reached|Token budget exhausted): )?$/;

/** An error of the server, without its call to pay. Any other text, such as an answer, is unchanged. */
export function withoutUpgrade(text: string): string {
  for (const [pattern, replacement] of UPGRADE_TEXTS) {
    const match = pattern.exec(text);
    if (match && ERROR_START.test(text.slice(0, match.index))) return text.replace(pattern, replacement);
  }
  return text;
}
