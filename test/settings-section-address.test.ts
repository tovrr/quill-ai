import { afterEach, expect, it, vi } from "vitest";
import { keepHashOnRefresh } from "@/components/settings/SettingsSection";

afterEach(() => vi.unstubAllGlobals());

it("gives the address of the open section to the router", () => {
  const replaceState = vi.fn();
  vi.stubGlobal("window", { location: { href: "https://nirlo.app/settings#connections" }, history: { replaceState } });

  keepHashOnRefresh();

  expect(replaceState).toHaveBeenCalledWith(null, "", "https://nirlo.app/settings#connections");
});
