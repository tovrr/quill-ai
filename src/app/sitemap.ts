import type { MetadataRoute } from "next";
import { getSiteUrl, PUBLIC_PAGES } from "@/lib/seo/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl();
  return PUBLIC_PAGES.map((path) => ({
    url: path === "/" ? base : `${base}${path}`,
    changeFrequency: path === "/" || path === "/pricing" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path === "/pricing" ? 0.8 : 0.5,
  }));
}
