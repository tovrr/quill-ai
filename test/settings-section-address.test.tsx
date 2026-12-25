import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { keepHashOnRefresh, SettingsNav } from "@/components/settings/SettingsSection";

// A server render runs no effect: this keeps the ones the page asks for.
const effects = vi.hoisted((): unknown[] => []);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: unknown) => void effects.push(effect),
}));

afterEach(() => vi.unstubAllGlobals());

it("starts with the list of sections", () => {
  renderToString(
    <LocaleProvider messages={null}>
      <SettingsNav />
    </LocaleProvider>,
  );
  expect(effects).toContain(keepHashOnRefresh);
});

it("gives the router the address of each section opened by a click, until it is stopped", () => {
  const replaceState = vi.fn();
  const location = { href: "https://nirlo.app/settings" };
  const page = Object.assign(new EventTarget(), { location, history: { replaceState } });
  vi.stubGlobal("window", page);

  const stop = keepHashOnRefresh();
  expect(replaceState).not.toHaveBeenCalled();

  location.href = "https://nirlo.app/settings#connections";
  page.dispatchEvent(new Event("hashchange"));
  expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "https://nirlo.app/settings#connections");

  stop();
  page.dispatchEvent(new Event("hashchange"));
  expect(replaceState).toHaveBeenCalledTimes(1);
});
