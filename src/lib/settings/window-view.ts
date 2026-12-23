export type SettingsSection = "general" | "usage" | "appearance" | "privacy" | "account";

/**
 * What the settings window shows. Phones show the list of sections (`detail: false`), then one
 * section at a time; from `md` both are side by side and only `section` matters.
 */
export type SettingsView = { section: SettingsSection; detail: boolean };

export function initialSettingsView(initialSection?: SettingsSection): SettingsView {
  return { section: initialSection ?? "general", detail: initialSection !== undefined };
}

/** Where "back" leads: the list, or out of a window that was opened on one section. */
export function settingsViewAfterBack(view: SettingsView, initialSection?: SettingsSection): SettingsView | "close" {
  return initialSection ? "close" : { ...view, detail: false };
}
