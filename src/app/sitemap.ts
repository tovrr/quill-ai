import type { MetadataRoute } from "next";
import { GUIDES } from "@/lib/docs/guides";
import { getSiteUrl, languageUrls, PUBLIC_PAGES, TRANSLATED_PAGES } from "@/lib/seo/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl();
  const guides = GUIDES.map(({ slug }) => `/docs/${slug}`);
  const pages: MetadataRoute.Sitemap = [...PUBLIC_PAGES, ...guides].map((path) => ({
    url: path === "/" ? base : `${base}${path}`,
    changeFrequency: path === "/" || path === "/pricing" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path === "/pricing" ? 0.8 : 0.5,
  }));
  // A page that exists in two languages is listed at both addresses, each naming the two.
  return pages.flatMap((entry) => {
    const page = TRANSLATED_PAGES.find((path) => languageUrls(path, base).en === entry.url);
    if (!page) return [entry];
    const languages = languageUrls(page, base);
    return [languages.en, languages.fr].map((url) => ({ ...entry, url, alternates: { languages } }));
  });
}
