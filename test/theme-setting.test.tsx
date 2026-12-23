import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppearancePanel } from "@/components/settings/PreferencePanels";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

const current = vi.hoisted(() => ({ theme: undefined as string | undefined }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: current.theme, setTheme: vi.fn() }) }));

function pressed(theme?: string) {
  current.theme = theme;
  const html = renderToStaticMarkup(<AppearancePanel settings={DEFAULT_SETTINGS} update={() => {}} />);
  return [...html.matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map(([, on, label]) => [label, on === "true"]);
}

describe("theme setting", () => {
  it("offers the three themes and marks the current one", () => {
    expect(pressed("light")).toEqual([["System", false], ["Light", true], ["Dark", false]]);
    expect(pressed("dark")).toEqual([["System", false], ["Light", false], ["Dark", true]]);
  });

  it("shows System when nothing was chosen", () => {
    expect(pressed()).toEqual([["System", true], ["Light", false], ["Dark", false]]);
  });
});
