import type { Metadata } from "next";
import { sitePath, type SitePage } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";
import { X_HANDLE } from "@/lib/seo/organization";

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
export const PUBLIC_PAGES = ["/", "/pricing", "/about", "/download", "/changelog", "/docs", "/privacy", "/terms", "/security", "/delete-account"] as const;

/** The pages that also exist in French, at /fr. */
export const TRANSLATED_PAGES: readonly SitePage[] = ["/", "/pricing", "/about", "/download", "/changelog", "/security", "/delete-account"];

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
    twitter: { card: "summary_large_image", site: X_HANDLE, title: shareTitle, description, images: ["/twitter-image"] },
    alternates: siteAlternates("fr", page),
  };
}

/** Metadata of an English public page: its own address, and its own title when the link is shared. */
export function englishMetadata(input: { path: (typeof PUBLIC_PAGES)[number]; title: string; description: string }): Metadata {
  const { path, title, description } = input;
  const page = TRANSLATED_PAGES.find((translated) => translated === path);
  const url = siteUrl("https://nirlo.app", path);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      url,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Nirlo social preview" }],
    },
    twitter: { card: "summary_large_image", site: X_HANDLE, title, description, images: ["/twitter-image"] },
    alternates: page ? siteAlternates("en", page) : { canonical: url },
  };
}

/**
 * App screens that anyone can open but that hold nothing to find in a search. They stay crawlable,
 * because a crawler has to read the page to see that it must not be indexed.
 */
const UNLISTED_PAGES = ["/login", "/forgot-password", "/reset-password", "/verify-email", "/templates", "/fr/templates", "/skills", "/mcp", "/runtimes"];

export function isUnlistedPage(pathname: string): boolean {
  return UNLISTED_PAGES.includes(pathname);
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
