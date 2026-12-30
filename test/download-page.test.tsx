import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AndroidAppProvider } from "@/components/AndroidApp";
import { DownloadView } from "@/components/site/DownloadView";
import { HomeView } from "@/components/site/HomeView";
import { DOWNLOADS } from "@/lib/downloads";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));

const count = (html: string, text: string) => html.split(text).length - 1;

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
    const inApp = (value: boolean, page: React.ReactNode) =>
      renderToStaticMarkup(<AndroidAppProvider value={value}>{page}</AndroidAppProvider>);
    const links = /href="\/(fr\/)?(pricing|download)"/;
    for (const page of [<DownloadView key="fr" locale="fr" />, <HomeView key="home" locale="en" />]) {
      expect(inApp(true, page).replace(/<a [^>]*hrefLang[^>]*>/g, "")).not.toMatch(links);
      expect(inApp(false, page)).toMatch(links);
    }
  });

  it("offers no file yet", () => {
    expect(Object.values(DOWNLOADS)).toEqual([null, null, null]);
  });
});
