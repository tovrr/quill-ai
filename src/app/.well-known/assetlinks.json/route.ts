import { NextResponse } from "next/server";
import { buildAssetLinks, parseCertFingerprints } from "@/lib/android-asset-links";

// Read at request time, so a fingerprint set in Vercel applies without a rebuild.
export const dynamic = "force-dynamic";

export function GET() {
  const statements = buildAssetLinks(parseCertFingerprints(process.env.ANDROID_APP_SHA256_CERT_FINGERPRINTS));
  return NextResponse.json(statements, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
