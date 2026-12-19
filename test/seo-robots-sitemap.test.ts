import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

afterEach(() => vi.unstubAllEnvs());

describe("robots.txt and sitemap", () => {
  it("lets production be indexed, keeps private areas out and points to the sitemap", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://nirlo.app");
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rule.allow).toBe("/");
    expect(rule.disallow).toEqual(expect.arrayContaining(["/api/", "/settings", "/share/"]));
    expect(r.sitemap).toBe("https://nirlo.app/sitemap.xml");
  });

  it("blocks every crawler on preview deployments", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rule.disallow).toBe("/");
    expect(r.sitemap).toBeUndefined();
  });

  it("lists only public pages on the production domain", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://nirlo.app/");
    const urls = sitemap().map((e) => e.url);
    expect(urls).toContain("https://nirlo.app");
    expect(urls).toContain("https://nirlo.app/pricing");
    expect(urls.some((u) => u.includes("/settings") || u.includes("/api/"))).toBe(false);
  });
});
