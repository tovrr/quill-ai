import type { Metadata } from "next";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AboutPage, { metadata as about } from "@/app/about/page";
import ChangelogPage, { metadata as changelog } from "@/app/changelog/page";
import DeleteAccountPage, { metadata as deleteAccount } from "@/app/delete-account/page";
import DownloadPage, { metadata as download } from "@/app/download/page";
import DocsPage, { metadata as docs } from "@/app/docs/page";
import GuidePage, { generateMetadata as guideMetadata } from "@/app/docs/[slug]/page";
import FrenchAboutPage, { metadata as frenchAbout } from "@/app/fr/about/page";
import FrenchChangelogPage, { metadata as frenchChangelog } from "@/app/fr/changelog/page";
import FrenchSecurityPage, { metadata as frenchSecurity } from "@/app/fr/security/page";
import SecurityPage, { metadata as security } from "@/app/security/page";
import FrenchDeleteAccountPage, { metadata as frenchDeleteAccount } from "@/app/fr/delete-account/page";
import FrenchDownloadPage, { metadata as frenchDownload } from "@/app/fr/download/page";
import FrenchHomePage, { metadata as frenchHome } from "@/app/fr/page";
import FrenchPricingPage, { metadata as frenchPricing } from "@/app/fr/pricing/page";
import HomePage, { metadata as home } from "@/app/page";
import PricingPage, { metadata as pricing } from "@/app/pricing/page";
import PrivacyPage, { metadata as privacy } from "@/app/privacy/page";
import TermsPage, { metadata as terms } from "@/app/terms/page";
import { GUIDES } from "@/lib/docs/guides";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), notFound: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));

const LINKEDIN = "https://www.linkedin.com/company/nirloapp/";
const X = "https://x.com/nirloapp";
const guide = { params: Promise.resolve({ slug: GUIDES[0].slug }) };

const PAGES: [string, "on" | "sur", () => ReactNode | Promise<ReactNode>, Metadata | Promise<Metadata>][] = [
  ["/", "on", HomePage, home],
  ["/about", "on", AboutPage, about],
  ["/pricing", "on", PricingPage, pricing],
  ["/delete-account", "on", DeleteAccountPage, deleteAccount],
  ["/security", "on", SecurityPage, security],
  ["/download", "on", DownloadPage, download],
  ["/changelog", "on", ChangelogPage, changelog],
  ["/docs", "on", DocsPage, docs],
  ["/docs/[slug]", "on", () => GuidePage(guide), guideMetadata(guide)],
  ["/privacy", "on", PrivacyPage, privacy],
  ["/terms", "on", TermsPage, terms],
  ["/fr", "sur", FrenchHomePage, frenchHome],
  ["/fr/about", "sur", FrenchAboutPage, frenchAbout],
  ["/fr/pricing", "sur", FrenchPricingPage, frenchPricing],
  ["/fr/delete-account", "sur", FrenchDeleteAccountPage, frenchDeleteAccount],
  ["/fr/security", "sur", FrenchSecurityPage, frenchSecurity],
  ["/fr/download", "sur", FrenchDownloadPage, frenchDownload],
  ["/fr/changelog", "sur", FrenchChangelogPage, frenchChangelog],
];

const organizations = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((match) => JSON.parse(match[1]));

/** These pages have two footers, and the screen shows one: `MobileFooter` under `xl`, `FooterLinks` above. */
const TWO_FOOTERS = /^(\/fr)?(\/|\/about|\/pricing|\/security|\/download|\/changelog)?$/;

describe("the profiles of Nirlo on LinkedIn and X", () => {
  it.each(PAGES)("are linked once per footer from %s, with a name to read aloud, and X knows the account", async (path, on, Page, metadata) => {
    const html = renderToStaticMarkup(await Page());
    const links = html.match(/<a [^>]*(?:linkedin|x)\.com[^>]*>/g) ?? [];
    expect(links).toHaveLength(TWO_FOOTERS.test(path) ? 4 : 2);
    links.forEach((link, index) => {
      expect(link).toContain(index % 2 === 0 ? `href="${LINKEDIN}" aria-label="Nirlo ${on} LinkedIn"` : `href="${X}" aria-label="Nirlo ${on} X"`);
    });
    expect((await metadata).twitter).toMatchObject({ site: "@nirloapp" });
    expect(organizations(html)).toHaveLength(path === "/" || path === "/fr" ? 1 : 0);
  });

  it("are the profiles search engines read on the home page", () => {
    expect(organizations(renderToStaticMarkup(<HomePage />))[0]).toMatchObject({
      "@type": "Organization",
      name: "Nirlo",
      url: "https://nirlo.app",
      sameAs: [LINKEDIN, X],
    });
  });
});
