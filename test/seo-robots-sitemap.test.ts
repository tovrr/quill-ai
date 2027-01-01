import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { metadata as docsMetadata } from "@/app/docs/page";
import { metadata as pricingMetadata } from "@/app/pricing/page";
import { PUBLIC_PAGES } from "@/lib/seo/site";
import { proxy } from "@/proxy";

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

describe("public pages in a search result and in a shared link", () => {
  it("gives each page its own address and title", () => {
    expect(docsMetadata.alternates).toEqual({ canonical: "https://nirlo.app/docs" });
    expect(docsMetadata.openGraph).toMatchObject({ title: docsMetadata.title, url: "https://nirlo.app/docs" });
    expect(pricingMetadata.openGraph).toMatchObject({ title: pricingMetadata.title, url: "https://nirlo.app/pricing" });
  });

  it("keeps the app screens without content out of the index, and only them", () => {
    const robotsTag = (path: string) => proxy(new NextRequest(`https://nirlo.app${path}`)).headers.get("X-Robots-Tag");
    for (const path of ["/login", "/verify-email", "/templates", "/fr/templates", "/skills", "/mcp", "/runtimes"]) expect(robotsTag(path)).toBe("noindex");
    for (const path of [...PUBLIC_PAGES, "/fr", "/fr/pricing", "/docs/connect-claude-code"]) expect(robotsTag(path)).toBeNull();
  });
});
