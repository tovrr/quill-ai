/** The account of Nirlo on X, named on the card of every link shared there (twitter:site). */
export const X_HANDLE = "@nirloapp";

export const LINKEDIN_URL = "https://www.linkedin.com/company/nirloapp/";
export const X_URL = "https://x.com/nirloapp";

/** Who Nirlo is, for search engines (schema.org): shown on the home page only. */
export const ORGANIZATION = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": "https://nirlo.app/#organization",
  name: "Nirlo",
  url: "https://nirlo.app",
  logo: "https://nirlo.app/icon-512.png",
  sameAs: [LINKEDIN_URL, X_URL],
} as const;
