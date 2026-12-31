import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ query: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: async () => null } }));

import LoginPage from "@/app/login/page";
import { PricingView } from "@/components/site/PricingView";
import { HomeView } from "@/components/site/HomeView";

/** The submit button names the open tab. */
const opensSignUp = (query: string) => {
  address.query = query;
  return renderToStaticMarkup(<LoginPage />).includes("Create account<");
};

beforeEach(() => {
  address.query = "";
});

describe("the tab /login opens on", () => {
  it("is sign-up from the address, and sign-in for anything else", () => {
    expect(opensSignUp("tab=signup")).toBe(true);
    expect(opensSignUp("")).toBe(false);
    expect(opensSignUp("tab=other")).toBe(false);
  });

  it("is sign-up from Try Free on the home page, in both languages", () => {
    for (const [locale, label] of [["en", "Try Free"], ["fr", "Essai gratuit"]] as const) {
      const link = renderToStaticMarkup(<HomeView locale={locale} />).match(new RegExp(`<a[^>]*href="/login([^"]*)"[^>]*>${label}<`));
      expect(link?.[1], label).toBe("?tab=signup");
    }
  });

  it("is sign-up from the buttons of the pricing page, in both languages", () => {
    for (const locale of ["en", "fr"] as const) {
      const links = renderToStaticMarkup(<PricingView locale={locale} />).match(/href="\/login[^"]*"/g);
      expect(links, locale).toEqual(Array(3).fill('href="/login?tab=signup"'));
    }
  });
});
