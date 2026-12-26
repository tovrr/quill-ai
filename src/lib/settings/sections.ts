export const SETTINGS_SECTIONS = [
  "agent-activity",
  "connections",
  "billing",
  "limits",
  "general",
  "appearance",
  "privacy",
  "account",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSectionId = "billing";

/** The section of a hash such as "#agent-activity"; the default one when it names none. */
export function sectionFromHash(hash: string): SettingsSectionId {
  const id = hash.replace(/^#/, "");
  return SETTINGS_SECTIONS.find((section) => section === id) ?? DEFAULT_SECTION;
}

/** The id of the first thing on the page on phones. */
export const SETTINGS_TOP_ID = "settings-top";
