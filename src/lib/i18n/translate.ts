import type { FR } from "@/lib/i18n/fr";

/** The languages the interface exists in. English is the text written in the code. */
export const LOCALES = ["en", "fr"] as const;
export type Locale = (typeof LOCALES)[number];

/** Read by the server, so a page comes in the right language at once. */
export const LOCALE_COOKIE = "nirlo-locale";

export function parseLocale(value: string | undefined): Locale {
  return LOCALES.find((locale) => locale === value) ?? "en";
}

/** An English text that has a translation: a text missing from fr.ts does not compile. */
export type Message = keyof typeof FR;
export type Messages = Readonly<Record<string, string>>;

type Values = Readonly<Record<string, string | number>>;

/** `t("{n} a day", { n: 20 })`. */
export type Translate = (message: Message, values?: Values) => string;

/**
 * The text of a message in the language of `messages`; `null` is English. A key can end with a
 * context, not shown, when one English word needs two translations: "active|workflow".
 */
export function translate(messages: Messages | null, message: string, values?: Values): string {
  const text = messages && Object.hasOwn(messages, message) ? messages[message] : message.replace(/\|\w+$/, "");
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : hole));
}

/** The default of functions that also run without a page's language. */
export const inEnglish: Translate = (message, values) => translate(null, message, values);

/** The plan name sent by the server (src/lib/auth/entitlements.ts). A name not known here is shown as it is. */
export function planText(messages: Messages | null, label: string): string {
  const trial = /^Trial \((\d+)d left\)$/.exec(label);
  if (trial && messages) return translate(messages, "Trial ({days} days left)", { days: trial[1] });
  return translate(messages, label);
}

/** For dates: `undefined` keeps the default format in English. */
export function dateLocale(locale: Locale): string | undefined {
  return locale === "en" ? undefined : locale;
}

/** A price as each language writes it: 14.99 in English, 14,99 in French, 99 when there are no cents. */
export function priceText(price: number, locale: Locale): string {
  const text = Number.isInteger(price) ? String(price) : price.toFixed(2);
  return locale === "fr" ? text.replace(".", ",") : text;
}
