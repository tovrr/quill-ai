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
 * - appendUserAgent lets the server tell the app from a browser later (step 2), without guessing.
 * - errorPath shows www/error.html when the site cannot be reached (offline, DNS, server down).
 */
const QUILL_URL = process.env.QUILL_APP_URL ?? "https://quill-ai-xi.vercel.app";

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
