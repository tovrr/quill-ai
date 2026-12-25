import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  // Remove the X-Powered-By: Next.js header (reduces fingerprinting)
  poweredByHeader: false,

  // Strict image optimization — only allow known external domains via remotePatterns
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  // Turbopack root directory (fixes workspace root inference on some setups)
  turbopack: {
    root: process.cwd(),
  },

  async headers() {
    // Note: Content-Security-Policy is intentionally NOT set here.
    // It lives in src/proxy.ts where it can carry a per-request nonce that
    // matches the one Next.js applies to its RSC bootstrap <script> tags.
    // See src/proxy.ts for the buildCsp() implementation.
    const commonHeaders: Array<{ key: string; value: string }> = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    ];

    if (!isDev) {
      commonHeaders.splice(4, 0, { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
    }

    return [
      {
        source: "/(.*)",
        headers: commonHeaders,
      },
    ];
  },
};

export default withBundleAnalyzer(nextConfig);
