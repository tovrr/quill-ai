import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";
import { GET, OPTIONS } from "@/app/api/[[...path]]/route";
import { config } from "@/proxy";

const matches = (url: string) => doesProxyMatch({ config, nextConfig: {}, url });

describe("the paths that get the content security policy", () => {
  it.each(["/", "/login", "/nope", "/nope.svg", "/icon-nope.png", "/apinope", "/_next/staticnope", "/_next/imagenope", "/favicon.svg/nope", "/home/nope.png"])("%s gets it", (url) => {
    expect(matches(url)).toBe(true);
  });

  it.each(["/api", "/api/health", "/api/nope.svg", "/_next/static/a.js", "/_next/image", "/favicon.ico", "/favicon.svg", "/icon-192.png", "/icon-maskable-512.png", "/manifest.webmanifest"])("%s does not go through the proxy", (url) => {
    expect(matches(url)).toBe(false);
  });

  it("an unknown /api path answers with JSON, not with a page", async () => {
    for (const res of [GET(), OPTIONS()]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
    }
  });
});
