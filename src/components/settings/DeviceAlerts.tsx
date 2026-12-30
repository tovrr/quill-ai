"use client";

import { useEffect, useState } from "react";
import { useAndroidApp } from "@/components/AndroidApp";
import { useLocale, useT } from "@/components/LocaleProvider";
import type { Message } from "@/lib/i18n/translate";
import { readDeviceAlerts, turnAlertsOff, turnAlertsOn, type DeviceAlerts as State } from "@/lib/push/device";

const HINTS: Record<State, Message> = {
  on: "Alerts are on. You will see one when an Autopilot workflow ends, fails or needs you, and when Claude Code waits for your approval.",
  off: "When an Autopilot workflow ends, fails or needs you, and when Claude Code waits for your approval.",
  blocked: "Alerts are blocked. Allow notifications for Nirlo in your browser settings, then reload this page.",
  unsupported: "This browser cannot show alerts.",
  "needs-home-screen": "On iPhone and iPad, first add Nirlo to your Home Screen, then turn alerts on from there.",
};
const APP_HINT: Message = "Not in the app yet. Open nirlo.app in your phone's browser to turn them on.";
const FAILED_HINT: Message = "Alerts could not be changed. Please try again.";

/** What the row of settings shows. `state` is null until this browser has been asked. */
export function deviceAlertsView(state: State | null, inApp: boolean, failed: boolean): { hint: Message; canChange: boolean } {
  if (failed) return { hint: FAILED_HINT, canChange: true };
  if (inApp && state === "unsupported") return { hint: APP_HINT, canChange: false };
  return { hint: HINTS[state ?? "off"], canChange: state === "on" || state === "off" };
}

/** Applied as soon as it is switched, for this browser only. */
export function useDeviceAlerts() {
  const t = useT();
  const locale = useLocale();
  const inApp = useAndroidApp();
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  // Asked again when the language changes: the alerts follow it.
  useEffect(() => {
    let cancelled = false;
    readDeviceAlerts().then(
      (read) => !cancelled && setState(read),
      () => !cancelled && setState("off"),
    );
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const change = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      setState(await (on ? turnAlertsOn() : turnAlertsOff()));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  const { hint, canChange } = deviceAlertsView(state, inApp, failed);
  return { on: state === "on", hint: t(hint), disabled: busy || !canChange, change };
}
