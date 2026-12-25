import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { LocalDateTime } from "@/components/LocalDateTime";
import { AgentKeys } from "@/components/settings/AgentKeys";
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

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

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

  it("gives a key both of its dates in the same zone", () => {
    inBrowser.value = true;
    vi.stubEnv("TZ", "Europe/Brussels");
    const key = { id: "k1", label: "My laptop", created: "2026-12-25T23:10:00.000Z", lastUsed: "2026-12-25T23:24:00.000Z" };
    const html = renderToStaticMarkup(
      <LocaleProvider messages={null}>
        <AgentKeys keys={[key]} />
      </LocaleProvider>,
    ).replace(/\u202f/g, " ");
    expect(html).toContain("Created December 26, 2026 · Last used Dec 26, 12:24 AM");
  });
});
