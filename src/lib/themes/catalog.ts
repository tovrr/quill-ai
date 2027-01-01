import type { Locale, Message } from "@/lib/i18n/translate";

/** Finished sites by trade. The name, the hours and the colour go in without any AI; the chat makes later changes. */

export const THEME_TRADES = ["repair", "restaurant"] as const;
export type ThemeTrade = (typeof THEME_TRADES)[number];
export type ThemeId = "atelier" | "circuit" | "auberge" | "grande-table";

export type Theme = {
  id: ThemeId;
  trade: ThemeTrade;
  name: string;
  style: Message;
  /** The first one is the theme's own colour. */
  colors: readonly string[];
  /** Shown in the gallery until the visitor writes a name. Never saved. */
  exampleName: string;
};

export const THEMES: readonly Theme[] = [
  { id: "circuit", trade: "repair", name: "Circuit", style: "Dark style", colors: ["#35d07f", "#4aa3ff", "#ffb02e", "#ff6a5c", "#c9a2ff"], exampleName: "Atelier Nova" },
  { id: "grande-table", trade: "restaurant", name: "Grande table", style: "Light style", colors: ["#2f5a3c", "#8c2f2b", "#7a5a12", "#234d6e", "#55304f"], exampleName: "La Table d’Inès" },
  { id: "atelier", trade: "repair", name: "Atelier", style: "Light style", colors: ["#1f5eff", "#0b7a66", "#c2410c", "#f2c400", "#333b4d"], exampleName: "Atelier Nova" },
  { id: "auberge", trade: "restaurant", name: "Auberge", style: "Dark style", colors: ["#e2663a", "#d9a441", "#8db05a", "#c94a4a", "#6aa5b8"], exampleName: "La Table d’Inès" },
];

export function findTheme(id: unknown): Theme | undefined {
  return THEMES.find((theme) => theme.id === id);
}

/** First and last day open, Monday is 0. */
export const OPEN_DAYS = ["0-4", "0-5", "0-6", "1-5", "1-6"] as const;
export type OpenDays = (typeof OPEN_DAYS)[number];

export type ThemeValues = {
  name: string;
  city: string;
  address: string;
  phone: string;
  days: OpenDays;
  /** "10:00" */
  opens: string;
  closes: string;
  color: string;
};

/** The longest text of each field. */
export const THEME_TEXT_LIMITS = { name: 60, city: 60, address: 120, phone: 30 } as const;

export function defaultThemeValues(theme: Theme): ThemeValues {
  return { name: "", city: "", address: "", phone: "", days: "1-5", opens: "10:00", closes: "18:30", color: theme.colors[0] };
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const COLOR = /^#[0-9a-f]{6}$/i;

/** A text field of the form as the page shows it: spaces alone are no text. */
const cleanThemeText = (text: string) => text.replace(/\s+/g, " ").trim();

/** Control characters and half an emoji: the database refuses them. */
const INVALID = /[\p{Cc}\p{Cs}]/gu;

/** The same for the form, where the longest length can cut an emoji in two. */
export const typedThemeText = (text: string) => cleanThemeText(cleanThemeText(text).replace(INVALID, ""));

/** What the browser sent, or null when a field is not what the form can give. */
export function parseThemeValues(input: unknown): ThemeValues | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as Record<string, unknown>;
  const texts = {} as Record<keyof typeof THEME_TEXT_LIMITS, string>;
  for (const field of Object.keys(THEME_TEXT_LIMITS) as (keyof typeof THEME_TEXT_LIMITS)[]) {
    const value = raw[field];
    if (typeof value !== "string") return null;
    texts[field] = cleanThemeText(value);
    if (texts[field].length > THEME_TEXT_LIMITS[field] || texts[field].search(INVALID) !== -1) return null;
  }
  const days = OPEN_DAYS.find((value) => value === raw.days);
  const { opens, closes, color } = raw;
  if (!texts.name || !days) return null;
  if (typeof opens !== "string" || !TIME.test(opens) || typeof closes !== "string" || !TIME.test(closes)) return null;
  if (typeof color !== "string" || !COLOR.test(color)) return null;
  return { ...texts, days, opens, closes, color: color.toLowerCase() };
}

export const DAY_NAMES: Record<Locale, readonly string[]> = {
  en: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  fr: ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"],
};
