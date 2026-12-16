import { ANDROID_PACKAGE_NAME } from "@/lib/mobile-auth";

/**
 * Digital Asset Links for the Android app (/.well-known/assetlinks.json). Android reads this
 * file to verify that the app may open links on our domain (the sign-in App Link, see
 * src/lib/mobile-auth.ts).
 *
 * The SHA-256 fingerprints of the app's signing certificates come from
 * ANDROID_APP_SHA256_CERT_FINGERPRINTS, comma-separated, either "AB:CD:…" as `keytool` and the
 * Play Console show them or 64 hex digits as `apksigner verify --print-certs` prints them. They
 * are served in the "AB:CD:…" form Android expects. With none set the list is empty: no app is
 * verified and sign-in goes through the browser fallback page.
 */
const HEX_64 = /^[0-9A-F]{64}$/;
const WITH_COLONS = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

export function parseCertFingerprints(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const value = part.trim().toUpperCase();
    if (WITH_COLONS.test(value)) seen.add(value);
    else if (HEX_64.test(value)) seen.add(value.match(/../g)!.join(":"));
  }
  return [...seen];
}

export type AssetLinkStatement = {
  relation: string[];
  target: { namespace: "android_app"; package_name: string; sha256_cert_fingerprints: string[] };
};

export function buildAssetLinks(fingerprints: string[]): AssetLinkStatement[] {
  if (fingerprints.length === 0) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE_NAME,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}
