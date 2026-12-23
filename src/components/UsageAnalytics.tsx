"use client";

import { useSyncExternalStore } from "react";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { dropWhenUsageAnalyticsOff, isUsageAnalyticsOn, subscribeToUsageAnalytics } from "@/lib/usage-analytics";

/** Vercel's measurement tools, unless "Usage analytics" is off in this browser. */
export function UsageAnalytics() {
  // The choice is in the browser: the server renders neither tool, so none loads before it is read.
  const on = useSyncExternalStore(subscribeToUsageAnalytics, isUsageAnalyticsOn, () => false);
  if (!on) return null;
  return (
    <>
      <Analytics beforeSend={dropWhenUsageAnalyticsOff} />
      <SpeedInsights beforeSend={dropWhenUsageAnalyticsOff} />
    </>
  );
}
