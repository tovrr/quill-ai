import type { ReactNode } from "react";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { GeneralPanel } from "@/components/settings/PreferencePanels";
import { LanguageLink } from "@/components/site/SiteLanguage";
import { ProNote } from "@/components/approvals/AgentApprovals";
import { Sidebar } from "@/components/layout/Sidebar";
import { GET as getTemplates } from "@/app/api/templates/route";
import { FR } from "@/lib/i18n/fr";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

const { cookie, menu, refresh, selects } = vi.hoisted(() => ({
  cookie: { value: undefined as string | undefined },
  menu: [] as (() => void)[],
  refresh: vi.fn(),
  selects: [] as { value: string; onValueChange: (value: string) => void }[],
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/agent", useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookie }) }));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: vi.fn(async () => ({ data: null })) } }));
vi.mock("@/components/ui/dropdown-menu", () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Part,
    DropdownMenuContent: Part,
    DropdownMenuItem: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => {
      menu.push(onClick);
      return <>{children}</>;
    },
    DropdownMenuTrigger: Part,
  };
});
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

  it("is kept by the entries of the More menu", () => {
    const opened = (messages: typeof FR | null) => {
      const assign = vi.fn();
      vi.stubGlobal("window", { location: { assign } });
      menu.length = 0;
      renderToStaticMarkup(<LocaleProvider messages={messages}><Sidebar approvalWaiting={false} /></LocaleProvider>);
      menu.forEach((open) => open());
      return assign.mock.calls.map(([href]) => href);
    };
    expect(opened(null)).toEqual(["/missions", "/artifacts", "/templates", "/mcp", "/skills", "/docs", "/pricing"]);
    expect(opened(FR)).toEqual(["/missions", "/artifacts", "/templates", "/mcp", "/skills", "/docs", "/fr/pricing"]);
  });
});

describe("the search of the page templates", () => {
  const found = async (locale: string | undefined, search: string) => {
    cookie.value = locale;
    const response = await getTemplates(new NextRequest(`http://localhost/api/templates?search=${encodeURIComponent(search)}`));
    return ((await response.json()).templates as { name: string }[]).map((template) => template.name);
  };

  it("finds the names and descriptions shown in French", async () => {
    expect(await found("fr", "Tableau de bord")).toEqual(["Analytics Dashboard"]);
    expect(await found("fr", "pensée pour la vente")).toEqual(["E-commerce Product Page"]);
  });

  it("does not ask for the accents or the typographic apostrophe", async () => {
    expect(await found("fr", "epure")).toEqual(["Minimal Portfolio"]);
    expect(await found("fr", "lancement d'un produit")).toEqual(["SaaS Product Launch"]);
  });

  it("still finds the English texts, and only them in English", async () => {
    expect(await found("fr", "Analytics Dashboard")).toEqual(["Analytics Dashboard"]);
    expect(await found(undefined, "analytics dashboard")).toEqual(["Analytics Dashboard"]);
    expect(await found(undefined, "Tableau de bord")).toEqual([]);
  });
});
