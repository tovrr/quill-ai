import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { LocalDateTime } from "@/components/LocalDateTime";
import { FR } from "@/lib/i18n/fr";

const { inBrowser } = vi.hoisted(() => ({ inBrowser: { value: false } }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: (_: unknown, client: () => unknown, server: () => unknown) => (inBrowser.value ? client() : server()),
  };
});

const show = (messages: typeof FR | null = null) =>
  renderToStaticMarkup(
    <LocaleProvider messages={messages}>
      <LocalDateTime iso="2026-12-25T23:24:00.000Z" />
    </LocaleProvider>,
  ).replace(/\u202f/g, " ");

describe("the time of an action", () => {
  afterEach(() => {
    inBrowser.value = false;
    vi.unstubAllEnvs();
  });

  it("is in UTC in the page the server sends, whatever the zone of the server", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(show()).toBe('<time dateTime="2026-12-25T23:24:00.000Z">Dec 25, 11:24 PM</time>');
  });

  it("is in the zone of the person in the browser, the date too", () => {
    inBrowser.value = true;
    vi.stubEnv("TZ", "Europe/Brussels");
    expect(show()).toContain("Dec 26, 12:24 AM");
    expect(show(FR)).toContain("26 déc., 00:24");
  });
});
