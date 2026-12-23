import { translate, type Message, type Messages } from "@/lib/i18n/translate";

/**
 * Texts that reach the screen as data, such as the errors of the server. They stay in English where
 * they are made, and are translated here, when shown.
 */
const SYSTEM_TEXTS: readonly Message[] = [
  "Failed to load repos ({status})",
  "Failed to save selection",
  "Failed to remove selection",
  "Failed to pull repo ({status})",
  "Unauthorized",
  "GitHub not connected",
  "Repo not selected. Select it in Settings first.",
  "No text files found in this repo (or all files were too large/binary).",
];

const EXACT: ReadonlySet<string> = new Set(SYSTEM_TEXTS);

const PATTERNS = SYSTEM_TEXTS.filter((text) => text.includes("{")).map((text) => {
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  const source = text
    .split(/\{\w+\}/)
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("(.+)");
  return { text, names, regex: new RegExp(`^${source}$`) };
});

/**
 * The text in the language of `messages`. A text not known here (a network error, a code of GitHub)
 * gives the translated `fallback`, or is returned as it is without one. English pages show it as it is.
 */
export function systemText(messages: Messages | null, text: string, fallback?: Message): string {
  if (!messages) return text;
  const known = text.trim();
  if (EXACT.has(known)) return translate(messages, known);
  for (const { text: pattern, names, regex } of PATTERNS) {
    const match = regex.exec(known);
    if (match) {
      const values = Object.fromEntries(names.map((name, i) => [name, systemText(messages, match[i + 1])]));
      return translate(messages, pattern, values);
    }
  }
  return fallback ? translate(messages, fallback) : text;
}
