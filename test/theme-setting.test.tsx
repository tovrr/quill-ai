import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppearancePanel } from "@/components/settings/PreferencePanels";
import { themeOptions } from "@/lib/theme";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

const current = vi.hoisted(() => ({ theme: undefined as string | undefined, setTheme: vi.fn() }));
const buttons = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next-themes", () => ({ useTheme: () => current }));
// Keeps the props of each button, so a click can be played without a DOM.
vi.mock("@/components/ui/button", () => ({
  Button: (props: Record<string, unknown>) => {
    buttons.props.push(props);
    return <button aria-pressed={props["aria-pressed"] as boolean}>{props.children as ReactNode}</button>;
  },
}));

beforeEach(() => {
  buttons.props = [];
  current.setTheme.mockClear();
});

function themeButtons(theme?: string) {
  current.theme = theme;
  renderToStaticMarkup(<AppearancePanel settings={DEFAULT_SETTINGS} update={() => {}} />);
  return buttons.props.filter((props) => props["aria-pressed"] !== undefined);
}

describe("themeOptions", () => {
  it("marks the current theme, and System when nothing was chosen", () => {
    const selected = (theme?: string) =>
      themeOptions(theme, () => {}).filter((option) => option.selected).map((option) => option.label);
    expect(selected("light")).toEqual(["Light"]);
    expect(selected("dark")).toEqual(["Dark"]);
    expect(selected("system")).toEqual(["System"]);
    expect(selected()).toEqual(["System"]);
  });

  it("sets its own theme when chosen", () => {
    const setTheme = vi.fn();
    for (const option of themeOptions("system", setTheme)) option.onSelect();
    expect(setTheme.mock.calls).toEqual([["system"], ["light"], ["dark"]]);
  });
});

describe("theme setting", () => {
  it("changes the theme when a button is clicked", () => {
    const shown = themeButtons("light");
    expect(shown.map((props) => [props.children, props["aria-pressed"]])).toEqual([
      ["System", false],
      ["Light", true],
      ["Dark", false],
    ]);
    for (const props of shown) (props.onClick as () => void)();
    expect(current.setTheme.mock.calls).toEqual([["system"], ["light"], ["dark"]]);
  });
});
