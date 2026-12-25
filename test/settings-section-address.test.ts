import { afterEach, expect, it, vi } from "vitest";
import { keepHashOnRefresh } from "@/components/settings/SettingsSection";

afterEach(() => vi.unstubAllGlobals());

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
