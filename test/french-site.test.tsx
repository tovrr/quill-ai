import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AboutPage, { metadata as aboutMetadata } from "@/app/about/page";
import DeleteAccountPage, { metadata as deleteAccountMetadata } from "@/app/delete-account/page";
import FrenchAboutPage, { metadata as frenchAboutMetadata } from "@/app/fr/about/page";
import FrenchSecurityPage, { metadata as frenchSecurityMetadata } from "@/app/fr/security/page";
import SecurityPage, { metadata as securityMetadata } from "@/app/security/page";
import FrenchDeleteAccountPage, { metadata as frenchDeleteAccountMetadata } from "@/app/fr/delete-account/page";
import DownloadPage, { metadata as downloadMetadata } from "@/app/download/page";
import ChangelogPage, { metadata as changelogMetadata } from "@/app/changelog/page";
import FrenchChangelogPage, { metadata as frenchChangelogMetadata } from "@/app/fr/changelog/page";
import FrenchDownloadPage, { metadata as frenchDownloadMetadata } from "@/app/fr/download/page";
import FrenchHomePage, { metadata as frenchHomeMetadata } from "@/app/fr/page";
import FrenchPricingPage, { metadata as frenchPricingMetadata } from "@/app/fr/pricing/page";
import HomePage, { metadata as homeMetadata } from "@/app/page";
import PricingPage, { metadata as pricingMetadata } from "@/app/pricing/page";
import sitemap from "@/app/sitemap";
import { PLACEHOLDERS, STARTER_PROMPTS, suggestionToAccept } from "@/components/HeroInput";
import { ACTIVITY_ROWS } from "@/components/home/ActivityPreview";
import { LocaleProvider } from "@/components/LocaleProvider";
import { checkoutText } from "@/components/pricing/CheckoutButton";
import { ACTIVE_WORKFLOW_LIMITS } from "@/lib/autopilot/active-limit";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { detectResearchIntent } from "@/lib/chat/research-intent";
import { AGENT_ACTIONS_RETENTION_DAYS } from "@/lib/data/agent-actions";
import { THEMES } from "@/lib/themes/catalog";
import { FR } from "@/lib/i18n/fr";
import { CHECKOUT_FR, HERO_FR } from "@/lib/i18n/site-client-fr";
import { SITE_FR } from "@/lib/i18n/site-fr";
import { PLANS } from "@/lib/stripe/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));

const render = (node: React.ReactNode) => renderToStaticMarkup(node).replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

const PAGES = [
  { en: "/", fr: "/fr", English: HomePage, French: FrenchHomePage, metadata: homeMetadata, frenchMetadata: frenchHomeMetadata },
  { en: "/about", fr: "/fr/about", English: AboutPage, French: FrenchAboutPage, metadata: aboutMetadata, frenchMetadata: frenchAboutMetadata },
  { en: "/pricing", fr: "/fr/pricing", English: PricingPage, French: FrenchPricingPage, metadata: pricingMetadata, frenchMetadata: frenchPricingMetadata },
  { en: "/delete-account", fr: "/fr/delete-account", English: DeleteAccountPage, French: FrenchDeleteAccountPage, metadata: deleteAccountMetadata, frenchMetadata: frenchDeleteAccountMetadata },
  { en: "/security", fr: "/fr/security", English: SecurityPage, French: FrenchSecurityPage, metadata: securityMetadata, frenchMetadata: frenchSecurityMetadata },
  { en: "/download", fr: "/fr/download", English: DownloadPage, French: FrenchDownloadPage, metadata: downloadMetadata, frenchMetadata: frenchDownloadMetadata },
  { en: "/changelog", fr: "/fr/changelog", English: ChangelogPage, French: FrenchChangelogPage, metadata: changelogMetadata, frenchMetadata: frenchChangelogMetadata },
];
const url = (path: string) => `https://nirlo.app${path === "/" ? "" : path}`;
/** The same word in both languages, and the names of the themes. */
const SAME = new Set([...Object.entries({ ...FR, ...SITE_FR, ...HERO_FR }).flatMap(([en, fr]) => (en === fr ? [en] : [])), ...THEMES.map((theme) => theme.name)]);

/** The link of the footer on a phone, where "Documentation" does not fit. */
const SHORT_DOCS = "Docs";

/** Every text and every spoken or hovered attribute of a page, one by one. */
function shown(html: string): string[] {
  const attributes = [...html.matchAll(/ (?:alt|title|aria-label)="([^"]*)"/g)].map((match) => match[1]);
  return [...html.replace(/<script\b[^>]*>.*?<\/script>/gs, "").replace(/<[^>]*>/g, "\n").split("\n"), ...attributes].map((text) => text.trim()).filter(Boolean);
}

describe.each(PAGES)("$fr", ({ en, fr, English, French, metadata, frenchMetadata }) => {
  const english = render(<English />);
  const french = render(<French />);

  it("leaves none of the translated texts in English", () => {
    const texts = new Set<string>([...Object.keys(SITE_FR), ...Object.keys(HERO_FR), ...Object.keys(CHECKOUT_FR)].map((text) => text.trim()));
    expect(shown(french).filter((text) => texts.has(text) && !SAME.has(text) && text !== SHORT_DOCS)).toEqual([]);
    expect(french).toContain('lang="fr"');
    expect(french).not.toContain("encore en anglais");
  });

  it("says the same thing as the English page, block by block", () => {
    const count = (html: string) => (html.match(/<(h1|h2|h3|li|a|button)\b/g) ?? []).length;
    expect(count(french)).toBe(count(english));
  });

  // The theme button (src/components/ThemeToggle.tsx) belongs to the app, and is still in English.
  it("shares no text with the English page but names and numbers", () => {
    const common = shown(french).filter((text) => shown(english).includes(text) && /[a-z]{3}/i.test(text) && !SAME.has(text));
    const names = [...ACTIVITY_ROWS.flatMap(({ where, action, detail }) => [where, action, detail]), "Theme", "Tab", "Android", "Free", "Pro", "Team", "Auto", "Nirlo", "support@nirlo.app", "security@nirlo.app", `© ${new Date().getFullYear()} Nirlo`, "LinkedIn", SHORT_DOCS];
    expect(common.filter((text) => !names.includes(text) && !text.startsWith("Theme —"))).toEqual([]);
  });

  it("keeps the visitor in the language, and links the two pages to each other", () => {
    const languageLink = (html: string) => /<a href="([^"]+)" hrefLang="(\w+)" lang="\2"/.exec(html)?.slice(1);
    expect(languageLink(french)).toEqual([en, "en"]);
    expect(languageLink(english)).toEqual([fr, "fr"]);
    const links = [...french.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]).filter((link) => !link.includes('hrefLang="en"'));
    expect(links.filter((link) => /href="\/(about|pricing|download|changelog)?"/.test(link))).toEqual([]);
  });

  it("names both addresses for search engines", () => {
    const languages = { en: url(en), fr: url(fr), "x-default": url(en) };
    expect(metadata.alternates).toEqual({ canonical: url(en), languages });
    expect(frenchMetadata.alternates).toEqual({ canonical: url(fr), languages });
    expect(metadata.openGraph).toMatchObject({ url: url(en) });
    expect(frenchMetadata.openGraph).toMatchObject({ locale: "fr_FR", url: url(fr) });
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://nirlo.app");
    const entries = sitemap().filter((entry) => entry.url === url(en) || entry.url === url(fr));
    vi.unstubAllEnvs();
    expect(entries.map((entry) => [entry.url, entry.alternates])).toEqual([[url(en), { languages }], [url(fr), { languages }]]);
  });

  it("follows the address, not the language of the app", () => {
    expect(render(<LocaleProvider messages={FR}><English /></LocaleProvider>)).toBe(english);
    expect(render(<LocaleProvider messages={null}><French /></LocaleProvider>)).toBe(french);
  });
});

describe("French texts of the site", () => {
  it("writes prices the French way", () => {
    const html = render(<FrenchPricingPage />);
    expect(html).toContain(">14,99\u00a0€</span>");
    expect(html).not.toMatch(/\$|€14/);
    expect(render(<PricingPage />)).toContain(">€14.99</span>");
  });

  it("puts French examples in the box, since they are sent to the AI", () => {
    expect(suggestionToAccept({ value: "", placeholderIndex: 1, reducedMotion: false, locale: "fr" })).toBe(HERO_FR[PLACEHOLDERS[1]]);
    const html = render(<FrenchHomePage />);
    for (const { prompt } of STARTER_PROMPTS) expect(html).toContain(HERO_FR[prompt]);
  });

  it("makes each example do the same thing as in English: build a page, search the web or answer", () => {
    const examples = [...PLACEHOLDERS, ...STARTER_PROMPTS.map(({ prompt }) => prompt)];
    for (const example of examples) {
      const french = HERO_FR[example];
      expect([detectBuildIntent(french), detectResearchIntent(french)], french).toEqual([detectBuildIntent(example), detectResearchIntent(example)]);
    }
    const builds = STARTER_PROMPTS.filter(({ prompt }) => detectBuildIntent(HERO_FR[prompt])).map(({ label }) => label);
    expect(builds).toEqual(["Build a page"]);
  });

  it("explains a refused payment in French, whatever the server answers", () => {
    expect(checkoutText("fr", "You already have a subscription. Manage it from Settings > Plan and usage.")).toContain("déjà un abonnement");
    expect(checkoutText("fr", "Pro is not on sale yet.")).toBe("Pro n’est pas encore en vente.");
    expect(checkoutText("fr", "Plan is not configured for checkout")).toBe(CHECKOUT_FR["Failed to create checkout session"]);
    expect(checkoutText("en", "Plan is not configured for checkout")).toBe("Plan is not configured for checkout");
  });
});

describe("no promise the app does not keep", () => {
  it("gives the real numbers of the log and of Autopilot, and what only Pro can do", () => {
    expect(PLANS.FREE.features).toContain(`Log of the actions of Claude Code and your chats, kept for ${AGENT_ACTIONS_RETENTION_DAYS} days`);
    expect(PLANS.FREE.features).toContain(`Autopilot: ${ACTIVE_WORKFLOW_LIMITS.free} active workflows`);
    expect(PLANS.PRO.features).toContain(`Autopilot: ${ACTIVE_WORKFLOW_LIMITS.pro} active workflows`);
    expect(PLANS.FREE.features.join(" ")).not.toMatch(/approve|stop/i);
    expect(render(<PricingPage />)).toContain("not all of them");
  });

  it("has no community support and no annual plan notice", () => {
    for (const html of [render(<PricingPage />), render(<FrenchPricingPage />)]) expect(html).not.toMatch(/community|communaut|notify|préviendrons/i);
  });
});
