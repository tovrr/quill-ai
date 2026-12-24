# Quill AI for Android

Capacitor app that loads the hosted Quill web app (`capacitor.config.ts`). Step 1 of the mobile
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

## Icons

`node scripts/android-icons.mjs` (from the repository root) regenerates the launcher icons and
splash screens from `public/icon-maskable-512.png` and the Nirlo wordmark. Run
`node scripts/generate-icons.mjs` first if the logo changed.

## Known limits (step 1)

- Google sign-in opens in the browser and does not come back to the app yet (step 2). E-mail
  and password sign-in works.
- No push notifications and no in-app purchase yet.
