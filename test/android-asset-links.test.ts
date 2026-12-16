import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAssetLinks, parseCertFingerprints } from "@/lib/android-asset-links";

const COLONS = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");
const HEX = COLONS.replace(/:/g, "").toLowerCase();

describe("parseCertFingerprints", () => {
  it("reads both the keytool form and the apksigner form, uppercased with colons", () => {
    expect(parseCertFingerprints(COLONS)).toEqual([COLONS]);
    expect(parseCertFingerprints(HEX)).toEqual([COLONS]);
    expect(parseCertFingerprints(` ${COLONS.toLowerCase()} `)).toEqual([COLONS]);
  });

  it("keeps several, drops duplicates and anything that is not a SHA-256 fingerprint", () => {
    const other = "AB:".repeat(31) + "AB";
    expect(parseCertFingerprints(`${COLONS},${HEX}, ${other},nope,${HEX.slice(2)},`)).toEqual([COLONS, other]);
  });

  it("is empty without a value", () => {
    expect(parseCertFingerprints(undefined)).toEqual([]);
    expect(parseCertFingerprints("")).toEqual([]);
  });
});

describe("buildAssetLinks", () => {
  it("names the app.nirlo package and the given fingerprints", () => {
    expect(buildAssetLinks([COLONS])).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "app.nirlo", sha256_cert_fingerprints: [COLONS] },
      },
    ]);
  });

  it("verifies no app when there is no fingerprint", () => {
    expect(buildAssetLinks([])).toEqual([]);
  });
});

describe("GET /.well-known/assetlinks.json", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("serves JSON built from ANDROID_APP_SHA256_CERT_FINGERPRINTS", async () => {
    vi.stubEnv("ANDROID_APP_SHA256_CERT_FINGERPRINTS", HEX);
    const { GET } = await import("@/app/.well-known/assetlinks.json/route");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual(buildAssetLinks([COLONS]));
  });

  it("serves an empty list when the variable is not set", async () => {
    vi.stubEnv("ANDROID_APP_SHA256_CERT_FINGERPRINTS", "");
    const { GET } = await import("@/app/.well-known/assetlinks.json/route");
    expect(await GET().json()).toEqual([]);
  });
});
