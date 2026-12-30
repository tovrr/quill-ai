# Nirlo for Android

Capacitor app that loads the hosted Nirlo web app (`capacitor.config.ts`). Step 1 of the mobile
plan in `../ROADMAP.md`.

## Get a test APK

Every pull request that touches `mobile/` runs `.github/workflows/android-apk.yml`. Open the
run, download the `quill-ai-debug-apk` artifact, unzip it and install `app-debug.apk` on an
Android phone (allow installs from unknown sources). Debug builds only: nothing is signed for
the Play Store and nothing is published.

## Build locally

Needs Node 22, JDK 21 and the Android SDK (`ANDROID_HOME`).

```bash
cd mobile
npm ci
npm run apk:debug
```

The APK is in `android/app/build/outputs/apk/debug/`. Set `NIRLO_APP_URL` before `npx cap
sync` to point the app at a preview deployment instead of production.

## Build the signed app for Google Play

`.github/workflows/android-release.yml` builds the signed app bundle (`.aab`). It is started by
hand, on `main` only, and it uploads nothing to Google: the owner downloads the
`nirlo-release-aab` artifact and adds it in the Play Console.

It needs four repository secrets, set by the owner. They are never written in this repository:

| Secret | Value |
|---|---|
| `ANDROID_RELEASE_KEYSTORE_BASE64` | the upload keystore file, in base64 |
| `ANDROID_RELEASE_KEYSTORE_PASSWORD` | its password |
| `ANDROID_RELEASE_KEY_ALIAS` | the name of the key in it |
| `ANDROID_RELEASE_KEY_PASSWORD` | the password of that key |

The version code is the workflow's run number, so each run gives a new one. With Play App Signing,
Google signs the installed app with its own key: the fingerprint that goes in
`ANDROID_APP_SHA256_CERT_FINGERPRINTS` is the one shown in the Play Console, not the upload key's.

## Icons

`node scripts/android-icons.mjs` (from the repository root) regenerates the launcher icons and
splash screens from `public/icon-maskable-512.png` and the Nirlo wordmark. Run
`node scripts/generate-icons.mjs` first if the logo changed.

## Known limits

- Google and GitHub sign-in open in the browser, then come back to the app. Until the App Link is
  verified for the app's certificate, a page in the browser asks to open the app.
- No push notifications.
- Nothing is sold in the app: plans and prices are on the website only.
