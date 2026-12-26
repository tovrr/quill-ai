"use client";

import { createContext, useContext, type ReactNode } from "react";

const AndroidAppContext = createContext(false);

/** `value` comes from the server (root layout), so the first paint is already right. */
export function AndroidAppProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <AndroidAppContext.Provider value={value}>{children}</AndroidAppContext.Provider>;
}

export function useAndroidApp(): boolean {
  return useContext(AndroidAppContext);
}

/**
 * Prices, upgrades and the Stripe portal: shown on the website, never in the Android app, where
 * Google Play forbids them. Every new link to one of them goes in here.
 */
export function WebsiteOnly({ children, inApp = null }: { children: ReactNode; inApp?: ReactNode }) {
  return useAndroidApp() ? inApp : children;
}
