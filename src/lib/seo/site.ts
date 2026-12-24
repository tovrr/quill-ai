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
