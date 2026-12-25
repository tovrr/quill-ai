import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import SkillsPage from "@/app/skills/page";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";

vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push: vi.fn() }) }));

describe("the Skills page", () => {
  it("says that skills are not ready, and offers none to install", () => {
    const html = renderToStaticMarkup(<SkillsPage />);
    expect(html).toContain("Skills are coming soon");
    expect(html).not.toMatch(/Install|Built-in|available/);
  });

  it("says so in French", () => {
    const html = renderToStaticMarkup(<LocaleProvider messages={FR}><SkillsPage /></LocaleProvider>);
    expect(html).toContain("Les skills arrivent bientôt");
  });
});
