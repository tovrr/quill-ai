import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { MOBILE_TABS, MobileTabBar } from "@/components/layout/MobileTabBar";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { AppearancePanel, GeneralPanel, PrivacyPanel } from "@/components/settings/PreferencePanels";
import { FR } from "@/lib/i18n/fr";
import { parseLocale, planText, translate } from "@/lib/i18n/translate";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

vi.mock("next/navigation", () => ({ usePathname: () => "/agent", useRouter: () => ({ push: vi.fn() }) }));

/** The files already translated. Add the files of each new batch: a text left in English fails below. */
const TRANSLATED = [
  "app/settings/page.tsx",
  "components/layout/AccountMenu.tsx",
  "components/layout/DesktopSidebar.tsx",
  "components/layout/MobileTabBar.tsx",
  "components/layout/Sidebar.tsx",
  "components/settings/DailyLimits.tsx",
  "components/settings/DeleteAccount.tsx",
  "components/settings/DownloadData.tsx",
  "components/settings/GithubRepoPicker.tsx",
  "components/settings/PreferencePanels.tsx",
  "components/settings/SettingsIndex.tsx",
  "components/settings/SettingsLoadNotice.tsx",
  "components/settings/SettingsPreferences.tsx",
  "components/settings/SettingsSection.tsx",
  "components/settings/SignOutButton.tsx",
  "components/settings/UsageMeter.tsx",
  "components/ui/SettingsModal.tsx",
];

/** The same in every language. */
const NAMES = new Set(["Telegram", "Discord", "Slack", "Notion", "Linear", "Nirlo v1.0.0"]);
const TEXT_ATTRIBUTES = new Set(["placeholder", "title", "aria-label", "label", "hint", "alt", "name", "description", "cta"]);

/** Texts written in the JSX without `t`. */
function rawTexts(source: string): string[] {
  const file = ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{2}/.test(clean) && !NAMES.has(clean)) found.push(clean);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node.text);
    if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText()) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) add(node.initializer.text);
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression) {
      const branches = ts.isConditionalExpression(node.expression)
        ? [node.expression.whenTrue, node.expression.whenFalse]
        : [node.expression];
      for (const branch of branches) if (ts.isStringLiteral(branch)) add(branch.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const inFrench = (node: React.ReactNode) =>
  renderToStaticMarkup(<LocaleProvider messages={FR}>{node}</LocaleProvider>).replaceAll("&#x27;", "'");

describe("French texts", () => {
  it("keep the words in braces of the English text", () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [english, french] of Object.entries(FR)) {
      expect(french.trim(), english).not.toBe("");
      expect(holes(french), english).toEqual(holes(english));
    }
  });

  it("are used by every translated file", () => {
    expect(rawTexts('<p title="Close it">Hello {on ? "Yes" : t("No")}</p>')).toEqual(["Close it", "Hello", "Yes"]);
    for (const file of TRANSLATED) {
      expect(rawTexts(readFileSync(path.resolve(__dirname, "../src", file), "utf8")), file).toEqual([]);
    }
  });
});

describe("translate", () => {
  it("fills in the values, and leaves English as it is written", () => {
    expect(translate(FR, "{n} a day", { n: 20 })).toBe("20 par jour");
    expect(translate(null, "{n} a day", { n: 20 })).toBe("20 a day");
    expect(translate(null, "{n} a day", {})).toBe("{n} a day");
    expect(translate(FR, "toString")).toBe("toString");
  });

  it("knows the plan names sent by the server", () => {
    expect(planText(FR, "Trial (3d left)")).toBe("Essai (encore 3 j)");
    expect(planText(null, "Trial (3d left)")).toBe("Trial (3d left)");
    expect(planText(FR, "Another plan")).toBe("Another plan");
  });

  it("falls back to English for an unknown language", () => {
    expect([parseLocale("fr"), parseLocale("en"), parseLocale("xx"), parseLocale(undefined)]).toEqual(["fr", "en", "en", "en"]);
  });
});

describe("the interface in French", () => {
  it("translates the menu and keeps its links", () => {
    const html = inFrench(<MobileTabBar />);
    for (const label of ["Chat", "Agents", "Approbations", "Réglages"]) expect(html).toContain(label);
    for (const { href } of MOBILE_TABS) expect(html).toContain(`href="${href}"`);
  });

  it("translates the settings, labels passed as data included", () => {
    const panel = { settings: DEFAULT_SETTINGS, update: () => {} };
    const html = inFrench(
      <>
        <GeneralPanel {...panel} />
        <AppearancePanel {...panel} />
        <PrivacyPanel />
        <DailyLimits limits={{ fast: 20, thinking: 5, advanced: 5 }} canUsePaidModes={false} />
        <DeleteAccount initiallyOpen />
      </>,
    );
    for (const text of ["Langue des réponses", "Clair", "Sombre", "Mixte", "20 par jour", "Réflexion", "Tapez DELETE pour confirmer"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/>(Theme|Light|Dark|Workspace|Hybrid|Fast|Think)</);
  });
});
