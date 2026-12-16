import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Quill AI for Android (step 1 of the mobile plan in ROADMAP.md).
 *
 * The app loads the hosted Quill web app, like the desktop shell in desktop/. Quill needs its
 * server (API routes, database, Stripe), so its pages cannot be bundled into the app the way a
 * client-only app can; server.url is used on purpose and is the reason iOS comes later.
 *
 * - Links to other hosts open in the system browser (Capacitor's default when allowNavigation is
 *   empty). Google sign-in therefore leaves the app today; step 2 brings it back with a deep link.
 * - appendUserAgent lets the server tell the app from a browser (viewport, Google sign-in).
 * - errorPath shows www/error.html when the site cannot be reached (offline, DNS, server down).
 */
// Production by default. Builds can point elsewhere (a preview, a new domain) with QUILL_APP_URL;
// the APK workflow passes the QUILL_APP_URL repository variable when it is set. An empty value
// falls back to production instead of producing an app with no address.
const QUILL_URL = process.env.QUILL_APP_URL?.trim() || "https://quill-ai-xi.vercel.app";

const config: CapacitorConfig = {
  appId: "ai.quill.app",
  appName: "Quill AI",
  webDir: "www",
  server: {
    url: QUILL_URL,
    errorPath: "error.html",
  },
  android: {
    appendUserAgent: "QuillAndroid/1.0",
    webContentsDebuggingEnabled: false,
  },
};

export default config;
