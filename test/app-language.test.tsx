import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { GeneralPanel } from "@/components/settings/PreferencePanels";
import { LanguageLink } from "@/components/site/SiteLanguage";
import { ProNote } from "@/components/approvals/AgentApprovals";
import { FR } from "@/lib/i18n/fr";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

const { refresh, selects } = vi.hoisted(() => ({
  refresh: vi.fn(),
  selects: [] as { value: string; onValueChange: (value: string) => void }[],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("@/components/ui/select", () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Select: (props: { value: string; onValueChange: (value: string) => void; children: ReactNode }) => {
      selects.push(props);
      return <>{props.children}</>;
    },
    SelectContent: Part,
    SelectItem: Part,
    SelectTrigger: Part,
    SelectValue: Part,
  };
});

const page = { cookie: "" };
const panel = (messages: typeof FR | null) => {
  selects.length = 0;
  return renderToStaticMarkup(
    <LocaleProvider messages={messages}>
      <GeneralPanel settings={DEFAULT_SETTINGS} update={() => {}} />
    </LocaleProvider>,
  );
};

beforeEach(() => {
  page.cookie = "";
  refresh.mockReset();
  vi.stubGlobal("document", page);
  vi.stubGlobal("location", { protocol: "https:" });
});
afterEach(() => vi.unstubAllGlobals());

describe("the language of the app", () => {
  it("is offered first in the General settings, English until another is chosen", () => {
    expect(panel(null)).toMatch(/App language.*English.*Français.*Answer language/);
    expect(selects[0].value).toBe("en");
    expect(panel(FR)).toMatch(/Langue de l’appli.*English.*Français.*Langue des réponses/);
    expect(selects[0].value).toBe("fr");
  });

  it("is kept for the next visits and changes the open page", () => {
    panel(null);
    selects[0].onValueChange("fr");
    expect(page.cookie).toBe("nirlo-locale=fr; path=/; max-age=31536000; samesite=lax; secure");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("follows the language link of the public site", () => {
    LanguageLink({ locale: "en", page: "/" }).props.onClick();
    expect(page.cookie).toMatch(/^nirlo-locale=fr;/);
    LanguageLink({ locale: "fr", page: "/pricing" }).props.onClick();
    expect(page.cookie).toMatch(/^nirlo-locale=en;/);
  });

  it("is kept by the links from the app to the public site", () => {
    const link = (messages: typeof FR | null) =>
      renderToStaticMarkup(<LocaleProvider messages={messages}><ProNote /></LocaleProvider>);
    expect(link(FR)).toContain('href="/fr/pricing"');
    expect(link(null)).toContain('href="/pricing"');
  });
});
