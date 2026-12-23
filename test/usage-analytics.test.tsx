import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageAnalytics } from "@/components/UsageAnalytics";
import { PrivacyPanel } from "@/components/settings/PreferencePanels";
import { DEFAULT_SETTINGS, SETTINGS_KEY, saveAppSettings } from "@/lib/ui-settings";
import {
  dropWhenUsageAnalyticsOff,
  isUsageAnalyticsOn,
  setUsageAnalytics,
  subscribeToUsageAnalytics,
  USAGE_ANALYTICS_KEY,
} from "@/lib/usage-analytics";

type BeforeSend = (event: unknown) => unknown;
const tools = vi.hoisted(() => ({ rendered: [] as { name: string; beforeSend?: unknown }[] }));
const react = vi.hoisted(() => ({ hydrated: true }));
// Without a DOM, React only renders the server value: "hydrated" plays the browser's one.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_: unknown, client: () => unknown, server: () => unknown) =>
    react.hydrated ? client() : server(),
}));
vi.mock("@vercel/analytics/next", () => ({
  Analytics: (props: object) => (tools.rendered.push({ name: "analytics", ...props }), null),
}));
vi.mock("@vercel/speed-insights/next", () => ({
  SpeedInsights: (props: object) => (tools.rendered.push({ name: "speed", ...props }), null),
}));

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  tools.rendered = [];
  react.hydrated = true;
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const loadedTools = () => {
  tools.rendered = [];
  renderToStaticMarkup(<UsageAnalytics />);
  return tools.rendered.map((tool) => tool.name);
};

describe("usage analytics setting", () => {
  it("loads both tools by default and neither when it is off", () => {
    expect(loadedTools()).toEqual(["analytics", "speed"]);
    setUsageAnalytics(false);
    expect(loadedTools()).toEqual([]);
    setUsageAnalytics(true);
    expect(loadedTools()).toEqual(["analytics", "speed"]);
  });

  it("loads no tool before the browser's choice is known", () => {
    react.hydrated = false;
    expect(loadedTools()).toEqual([]);
  });

  it("stops the tools already loaded in the page", () => {
    loadedTools();
    const event = { type: "pageview", url: "https://example.com/" };
    const send = () => tools.rendered.map((tool) => (tool.beforeSend as BeforeSend)(event));
    expect(send()).toEqual([event, event]);
    setUsageAnalytics(false);
    expect(send()).toEqual([null, null]);
  });

  it("keeps the choice when the other preferences are saved", () => {
    setUsageAnalytics(false);
    saveAppSettings(DEFAULT_SETTINGS);
    expect(isUsageAnalyticsOn()).toBe(false);
  });

  it("follows the choice made with the earlier setting, until a new one is made", () => {
    store.set(SETTINGS_KEY, JSON.stringify({ analyticsEnabled: false }));
    expect(isUsageAnalyticsOn()).toBe(false);
    setUsageAnalytics(true);
    expect(isUsageAnalyticsOn()).toBe(true);
  });

  it("tells the page about a change here or in another tab, until it stops listening", () => {
    const listener = vi.fn();
    const stop = subscribeToUsageAnalytics(listener);
    setUsageAnalytics(false);
    window.dispatchEvent(new Event("storage"));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setUsageAnalytics(true);
    window.dispatchEvent(new Event("storage"));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("does not break when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    expect(() => setUsageAnalytics(false)).not.toThrow();
    expect(dropWhenUsageAnalyticsOff("event")).toBe("event");
  });

  it("shows the current choice in Privacy", () => {
    const state = () => /aria-checked="(\w+)"[^>]*aria-label="Usage analytics"|aria-label="Usage analytics"[^>]*aria-checked="(\w+)"/
      .exec(renderToStaticMarkup(<PrivacyPanel />))?.slice(1).find(Boolean);
    expect(state()).toBe("true");
    store.set(USAGE_ANALYTICS_KEY, "off");
    expect(state()).toBe("false");
  });
});
