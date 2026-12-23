import type { Message } from "@/lib/i18n/translate";

export type UserPresetId =
  | "custom"
  | "saas-marketer"
  | "fullstack-engineer"
  | "founder-gtm"
  | "analyst-reporting"
  | "creative-copywriter";

/** The languages the answers can be set to. `name` goes to the model, `label` is shown in Settings. */
export const ANSWER_LANGUAGES = {
  en: { name: "English", label: "English" },
  fr: { name: "French", label: "Français" },
  es: { name: "Spanish", label: "Español" },
  de: { name: "German", label: "Deutsch" },
  pt: { name: "Portuguese", label: "Português" },
  it: { name: "Italian", label: "Italiano" },
  ja: { name: "Japanese", label: "日本語" },
  zh: { name: "Chinese", label: "中文" },
  ar: { name: "Arabic", label: "العربية" },
  ko: { name: "Korean", label: "한국어" },
} as const;

/** "auto" gives the model no instruction: it follows the language of the message. */
export type AnswerLanguage = "auto" | keyof typeof ANSWER_LANGUAGES;

export type UserInstructionProfile = {
  language: AnswerLanguage;
  preset: UserPresetId;
  additionalInstructions: string;
};

export const DEFAULT_USER_PROFILE: UserInstructionProfile = {
  language: "auto",
  preset: "custom",
  additionalInstructions: "",
};

export const USER_PRESET_TEMPLATES: Record<UserPresetId, { label: Message; instructions: string }> = {
  custom: {
    label: "Custom",
    instructions: "",
  },
  "saas-marketer": {
    label: "SaaS Marketer",
    instructions:
      "Prioritize conversion-focused messaging, clear value props, strong CTA hierarchy, and practical social-proof sections.",
  },
  "fullstack-engineer": {
    label: "Full-stack Engineer",
    instructions:
      "Prefer production-ready architecture, typed code, clear folder structures, and explicit run/build instructions.",
  },
  "founder-gtm": {
    label: "Founder GTM",
    instructions:
      "Optimize for speed and execution. Provide practical launch steps, messaging angles, and measurable next actions.",
  },
  "analyst-reporting": {
    label: "Analyst Reporting",
    instructions:
      "Use concise structured outputs with assumptions, key metrics, and decision-ready recommendations.",
  },
  "creative-copywriter": {
    label: "Creative Copywriter",
    instructions:
      "Use sharp, audience-aware copy with a distinct voice, compelling hooks, and persuasive but natural CTA language.",
  },
};

export function normalizeUserProfile(value: unknown): UserInstructionProfile {
  if (!value || typeof value !== "object") return DEFAULT_USER_PROFILE;

  const candidate = value as Partial<UserInstructionProfile>;
  const preset =
    candidate.preset === "custom" ||
    candidate.preset === "saas-marketer" ||
    candidate.preset === "fullstack-engineer" ||
    candidate.preset === "founder-gtm" ||
    candidate.preset === "analyst-reporting" ||
    candidate.preset === "creative-copywriter"
      ? candidate.preset
      : "custom";

  // Only a known code is kept: the value comes from the browser and ends up in the system prompt.
  const language =
    typeof candidate.language === "string" && Object.hasOwn(ANSWER_LANGUAGES, candidate.language)
      ? candidate.language
      : "auto";

  return {
    language,
    preset,
    additionalInstructions:
      typeof candidate.additionalInstructions === "string"
        ? candidate.additionalInstructions.slice(0, 2000)
        : "",
  };
}

export function buildUserCustomizationPrompt(profile: UserInstructionProfile): string | null {
  const presetInstructions = USER_PRESET_TEMPLATES[profile.preset]?.instructions ?? "";
  const additional = profile.additionalInstructions.trim();
  const language = profile.language === "auto" ? null : ANSWER_LANGUAGES[profile.language].name;
  const hasCustom = Boolean(language || presetInstructions || additional);
  if (!hasCustom) return null;

  const lines: string[] = [
    "User customization profile (follow these unless they conflict with system safety rules or active Killer specialization):",
  ];

  if (language) {
    lines.push(
      `Answer language: write your answers, and the visible text of the pages you create, in ${language}, even when the user writes in another language. Use another language only when the user asks for it, for example for a translation. Keep code, commands and quotes as they are.`,
    );
  }

  if (profile.preset !== "custom") {
    lines.push(`Preset: ${USER_PRESET_TEMPLATES[profile.preset].label}`);
  }

  if (presetInstructions) {
    lines.push(`Preset instructions: ${presetInstructions}`);
  }

  if (additional) {
    lines.push(`Additional user instructions: ${additional}`);
  }

  return lines.join("\n");
}
