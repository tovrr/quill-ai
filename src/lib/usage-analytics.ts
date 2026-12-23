import { SETTINGS_KEY } from "@/lib/ui-settings";

/**
 * The "Usage analytics" choice: whether Vercel Web Analytics and Speed Insights may run in this
 * browser. It has its own key because the other preferences are saved together, from a copy that
 * could bring an old choice back. The usage counted for plan limits and costs is not concerned.
 */
export const USAGE_ANALYTICS_KEY = "nirlo-usage-analytics";

const listeners = new Set<() => void>();

export function isUsageAnalyticsOn(): boolean {
  try {
    const choice = localStorage.getItem(USAGE_ANALYTICS_KEY);
    if (choice !== null) return choice !== "off";
    // The setting removed in December 2026 was on by default: "false" there is someone's choice.
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")?.analyticsEnabled !== false;
  } catch {
    return true;
  }
}

export function setUsageAnalytics(on: boolean): void {
  try {
    localStorage.setItem(USAGE_ANALYTICS_KEY, on ? "on" : "off");
  } catch {
    // Storage is blocked: nothing is kept, and the switch stays where it was.
  }
  for (const listener of listeners) listener();
}

/** Calls back when the choice changes, in this tab or in another one. */
export function subscribeToUsageAnalytics(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * Last check before anything is sent. A script already loaded stays in the page after the
 * setting is turned off, so not rendering the components is not enough.
 */
export function dropWhenUsageAnalyticsOff<T>(event: T): T | null {
  return isUsageAnalyticsOn() ? event : null;
}
