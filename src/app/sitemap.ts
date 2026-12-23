import type { MetadataRoute } from "next";
import { GUIDES } from "@/lib/docs/guides";
import { getSiteUrl, PUBLIC_PAGES } from "@/lib/seo/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl();
  const guides = GUIDES.map(({ slug }) => `/docs/${slug}`);
  return [...PUBLIC_PAGES, ...guides].map((path) => ({
    url: path === "/" ? base : `${base}${path}`,
    changeFrequency: path === "/" || path === "/pricing" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path === "/pricing" ? 0.8 : 0.5,
  }));
}
