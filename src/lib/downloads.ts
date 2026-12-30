/**
 * Where each version of Nirlo can be installed from. `null` means it is not ready: the page then
 * says "Coming soon" and shows no link. Set an address only once that version is published and tested.
 */
export const DOWNLOADS = {
  android: null,
  computer: null,
  terminal: null,
} as const satisfies Record<string, string | null>;

export type DownloadLinks = Readonly<Record<keyof typeof DOWNLOADS, string | null>>;
