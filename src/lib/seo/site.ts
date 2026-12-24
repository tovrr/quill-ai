import type { Metadata } from "next";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

/** Public base URL used by robots.txt and the sitemap. */
export function getSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (explicit) {
    try {
      return new URL(explicit).origin;
    } catch {
      // fall through to the production domain
    }
  }
  return "https://nirlo.app";
}

/** Marketing pages that search engines may index. */
export const PUBLIC_PAGES = ["/", "/pricing", "/about", "/docs", "/privacy", "/terms"] as const;

/** The pages that also exist in French, at /fr. */
export const TRANSLATED_PAGES: readonly SitePage[] = ["/", "/pricing", "/about"];

const siteUrl = (base: string, path: string) => (path === "/" ? base : `${base}${path}`);

/** The address of a page in each language, for search engines. */
export function languageUrls(page: SitePage, base = "https://nirlo.app") {
  const en = siteUrl(base, sitePath("en", page));
  return { en, fr: siteUrl(base, sitePath("fr", page)), "x-default": en };
}

export function siteAlternates(locale: Locale, page: SitePage): NonNullable<Metadata["alternates"]> {
  const languages = languageUrls(page);
  return { canonical: languages[locale], languages };
}

export function frenchMetadata(input: { page: SitePage; title: string; shareTitle?: string; description: string }): Metadata {
  const { page, title, shareTitle = title, description } = input;
  return {
    title,
    description,
    openGraph: {
      title: shareTitle,
      description,
      type: "website",
      locale: "fr_FR",
      url: languageUrls(page).fr,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Nirlo" }],
    },
    twitter: { card: "summary_large_image", title: shareTitle, description, images: ["/twitter-image"] },
    alternates: siteAlternates("fr", page),
  };
}

/** Areas that hold user data or need a session: never indexed. */
export const PRIVATE_PATHS = [
  "/api/",
  "/admin",
  "/settings",
  "/workspace",
  "/share/",
  "/agent",
  "/autopilot",
  "/approvals",
  "/missions",
  "/artifacts",
  "/canvas-preview",
  "/success",
] as const;

/** Only the production deployment is indexed; previews stay out of search engines. */
export function isIndexable(): boolean {
  const env = process.env.VERCEL_ENV;
  return env === undefined || env === "production";
}
