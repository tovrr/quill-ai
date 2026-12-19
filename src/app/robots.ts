import type { MetadataRoute } from "next";
import { getSiteUrl, isIndexable, PRIVATE_PATHS } from "@/lib/seo/site";

export default function robots(): MetadataRoute.Robots {
  if (!isIndexable()) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  const base = getSiteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...PRIVATE_PATHS] },
    sitemap: `${base}/sitemap.xml`,
  };
}
