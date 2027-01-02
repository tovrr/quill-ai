import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FrenchTemplatesPage from "@/app/fr/templates/page";
import { LocaleProvider } from "@/components/LocaleProvider";
import { HomeView } from "@/components/site/HomeView";
import { FR } from "@/lib/i18n/fr";
import { THEMES } from "@/lib/themes/catalog";

const app = vi.hoisted(() => ({ language: "en" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: app.language }) }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/fr/templates",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));
vi.mock("@/components/layout/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("@/components/layout/MobileTabBar", () => ({ MobileTabBar: () => null }));

beforeEach(() => void (app.language = "en"));

describe("/fr/templates", () => {
  it("is in French even when the app is in English", async () => {
    const html = renderToStaticMarkup(await FrenchTemplatesPage());
    expect(html).toContain("Choisissez un thème");
    expect(html).not.toContain("Choose a theme");
  });

  it("uses the texts that the root layout already sent when the app is in French", async () => {
    app.language = "fr";
    const html = renderToStaticMarkup(<LocaleProvider messages={FR}>{await FrenchTemplatesPage()}</LocaleProvider>);
    expect(html).toContain("Choisissez un thème");
  });

  it.each([["fr", "/fr/templates"], ["en", "/templates"]] as const)("is opened by the home in %s, each picture at its theme", (locale, path) => {
    const html = renderToStaticMarkup(<HomeView locale={locale} />);
    expect(html).toContain(`href="${path}"`);
    for (const { id } of THEMES) {
      expect(html).toContain(`href="${path}?theme=${id}"`);
      expect(html).toContain(`src="/home/themes/${id}-${locale}.webp"`);
      expect(existsSync(`public/home/themes/${id}-${locale}.webp`)).toBe(true);
    }
    expect(html.match(/<img[^>]*home\/themes[^>]*>/g)?.every((img) => img.includes('loading="lazy"'))).toBe(true);
  });
});
