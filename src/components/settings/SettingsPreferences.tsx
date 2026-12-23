"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { AppearancePanel, GeneralPanel, PrivacyPanel } from "@/components/settings/PreferencePanels";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import { loadAppSettings, saveAppSettings, type AppSettings } from "@/lib/ui-settings";
import { useT } from "@/components/LocaleProvider";

const subscribeToNothing = () => () => {};

/** General, Appearance and Privacy on wide screens. Phones open them in the settings window. */
export function SettingsPreferences() {
  // The preferences are in this browser: nothing to show before the page is mounted.
  const mounted = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  return mounted ? <Preferences /> : null;
}

function Preferences() {
  const t = useT();
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [saved, setSaved] = useState(false);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };

  const withSave = (panel: ReactNode) => (
    <>
      {panel}
      <Button
        type="button"
        onClick={() => {
          saveAppSettings(settings);
          setSaved(true);
        }}
        className="mt-6 h-10 rounded-xl bg-quill-text px-4 font-semibold text-quill-bg hover:bg-quill-text/90"
      >
        {saved ? t("Saved") : t("Save changes")}
      </Button>
    </>
  );

  return (
    <>
      <SettingsSection id="general" title={t("General")} desktopOnly>
        {withSave(<GeneralPanel settings={settings} update={update} />)}
      </SettingsSection>
      <SettingsSection id="appearance" title={t("Appearance")} desktopOnly>
        {withSave(<AppearancePanel settings={settings} update={update} />)}
      </SettingsSection>
      <SettingsSection id="privacy" title={t("Privacy")} desktopOnly>
        <PrivacyPanel />
      </SettingsSection>
    </>
  );
}
