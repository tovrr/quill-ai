import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AndroidAppProvider } from "@/components/AndroidApp";
import { ChangelogView } from "@/components/site/ChangelogView";
import { DownloadView } from "@/components/site/DownloadView";
import { HomeView } from "@/components/site/HomeView";
import { CHANGELOG } from "@/lib/changelog";
import { DOWNLOADS } from "@/lib/downloads";
import { siteTranslator } from "@/lib/i18n/site";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));

const count = (html: string, text: string) => html.split(text).length - 1;

const inApp = (value: boolean, page: React.ReactNode) => renderToStaticMarkup(<AndroidAppProvider value={value}>{page}</AndroidAppProvider>);

describe("download page", () => {
  it("shows a version that is not ready as coming soon, with no link", () => {
    const html = renderToStaticMarkup(<DownloadView locale="en" links={{ android: null, computer: null, terminal: null }} />);
    expect(count(html, "Coming soon")).toBe(3);
    expect(html).not.toContain("Google Play");
    expect(html).not.toContain('href=""');
  });

  it("shows the link of a version that is ready, and only that one", () => {
    const android = "https://play.google.com/store/apps/details?id=app.nirlo";
    const html = renderToStaticMarkup(<DownloadView locale="fr" links={{ android, computer: null, terminal: null }} />);
    expect(html).toContain(`href="${android}"`);
    expect(count(html, "Bientôt")).toBe(2);
  });

  it("shows no price in the Android app, nor a way to download the app again", () => {
    const links = /href="\/(fr\/)?(pricing|download)"/;
    const pages = [
      <DownloadView key="fr" locale="fr" />,
      <HomeView key="home" locale="en" />,
      <ChangelogView key="changelog" locale="en" />,
      <ChangelogView key="changelog-fr" locale="fr" />,
    ];
    for (const page of pages) {
      expect(inApp(true, page).replace(/<a [^>]*hrefLang[^>]*>/g, "")).not.toMatch(links);
      expect(inApp(false, page)).toMatch(links);
    }
  });

  it.each(["en", "fr"] as const)("leaves the changelog entries of the website out of the Android app (%s)", (locale) => {
    const t = siteTranslator(locale);
    const titles = CHANGELOG.flatMap(({ entries }) => entries).filter(({ websiteOnly }) => websiteOnly).map(({ title }) => `>${t(title)}</h3>`);
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) {
      expect(inApp(false, <ChangelogView locale={locale} />)).toContain(title);
      expect(inApp(true, <ChangelogView locale={locale} />)).not.toContain(title);
    }
  });

  it("offers no file yet", () => {
    expect(Object.values(DOWNLOADS)).toEqual([null, null, null]);
  });
});
