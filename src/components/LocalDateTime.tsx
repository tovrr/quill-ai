"use client";

import { useSyncExternalStore } from "react";
import { useDateLocale } from "@/components/LocaleProvider";

const DATE_AND_TIME: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
export const LONG_DATE: Intl.DateTimeFormatOptions = { month: "long", day: "numeric", year: "numeric" };

const subscribeToNothing = () => () => {};

/**
 * Writes a moment in the time zone of the person who reads it. The server does not know that zone:
 * its text, and the first one in the browser, are in UTC.
 */
export function useLocalDateTime(): (iso: string, format?: Intl.DateTimeFormatOptions) => string {
  const locale = useDateLocale();
  const inBrowser = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  return (iso, format = DATE_AND_TIME) =>
    new Date(iso).toLocaleString(locale ?? "en-US", { ...format, timeZone: inBrowser ? undefined : "UTC" });
}

export function LocalDateTime({ iso }: { iso: string }) {
  return <time dateTime={iso}>{useLocalDateTime()(iso)}</time>;
}
