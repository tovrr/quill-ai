/**
 * Model prices, in US dollars, used to estimate what each call costs.
 *
 * Source for Google: https://ai.google.dev/gemini-api/docs/pricing (paid tier, Standard),
 * read on 2026-12-22 (Gemini 4 Hydrogen and Gemini Helium: 2027-01-02). Update the table when the provider changes its prices.
 *
 * A model missing from the table is never counted as free: it is charged at the highest
 * price in the table (UNPRICED_*), so an unknown model can only make the budget stricter.
 */

export type TextPrice = { inputPerMillionUsd: number; outputPerMillionUsd: number };

export type PriceSource = "env" | "table" | "free-model" | "self-hosted" | "unpriced";

/** Keyed by `${provider}:${model}`. */
export const TEXT_MODEL_PRICES: Readonly<Record<string, TextPrice>> = {
  "google:gemini-2.5-flash-lite": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
  "google:gemini-3.5-flash-lite": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  "google:gemini-4-hydrogen": { inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5 },
  // Not a default. Kept for ADVANCED_MODEL_OVERRIDE.
  "google:gemini-helium": { inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5 },
  // No longer the default of the Pro mode. Kept for the rows already saved and to go back to it.
  // Price from 2027-01-01. Until 2026-12-31 Google charges half of it, so the estimate is on the
  // strict side for the last days of December.
  "google:gemini-3.8-flash": { inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5 },
  // No longer selected by default (Google reroutes both since 2026-12-01). Kept for the rows
  // already saved and for the *_MODEL_OVERRIDE variables.
  "google:gemini-2.5-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  // Prompts up to 200k tokens; the largest chat context budget is 96k (token-budgets.ts).
  "google:gemini-2.5-pro": { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10 },
};

/** Highest text price in the table: Gemini 2.5 Pro for prompts over 200k tokens. */
export const UNPRICED_TEXT_PRICE: TextPrice = { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15 };

/** Keyed by `${provider}:${model}`, price per generated image. */
export const IMAGE_MODEL_PRICES: Readonly<Record<string, number>> = {
  // One 1K image. Prompt and thinking tokens are billed on top and not counted, so this is slightly low.
  "google:gemini-nano-banana-3": 0.0336,
  // Shut down on 2026-08-17. Kept for the rows already saved.
  "google:imagen-4.0-fast-generate-001": 0.02,
};

/** Highest image price in the table. */
export const UNPRICED_IMAGE_PRICE_USD = 0.0336;

/** Providers that run on our own or the customer's hardware: no per-token bill. */
export const SELF_HOSTED_PROVIDERS: readonly string[] = ["apex", "hermes"];
const SELF_HOSTED = new Set(SELF_HOSTED_PROVIDERS);

const ZERO_PRICE: TextPrice = { inputPerMillionUsd: 0, outputPerMillionUsd: 0 };

/** Optional price overrides kept from before the table (both values must be set). */
const ENV_TEXT_PRICES: Readonly<Record<string, readonly [string, string]>> = {
  "google:gemini-2.5-flash-lite": [
    "PRICE_GEMINI_25_FLASH_LITE_INPUT_PER_1M_USD",
    "PRICE_GEMINI_25_FLASH_LITE_OUTPUT_PER_1M_USD",
  ],
  "google:gemini-2.5-flash": ["PRICE_GEMINI_25_FLASH_INPUT_PER_1M_USD", "PRICE_GEMINI_25_FLASH_OUTPUT_PER_1M_USD"],
  "google:gemini-2.5-pro": ["PRICE_GEMINI_25_PRO_INPUT_PER_1M_USD", "PRICE_GEMINI_25_PRO_OUTPUT_PER_1M_USD"],
};

function parseUsdEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function envTextPrice(key: string, provider: string): TextPrice | undefined {
  const names: readonly [string, string] | undefined =
    ENV_TEXT_PRICES[key] ??
    (provider === "openrouter"
      ? ["PRICE_OPENROUTER_INPUT_PER_1M_USD", "PRICE_OPENROUTER_OUTPUT_PER_1M_USD"]
      : undefined);
  if (!names) return undefined;
  const input = parseUsdEnv(names[0]);
  const output = parseUsdEnv(names[1]);
  if (input == null || output == null) return undefined;
  return { inputPerMillionUsd: input, outputPerMillionUsd: output };
}

export function resolveTextPrice(provider: string, model: string): { price: TextPrice; source: PriceSource } {
  if (SELF_HOSTED.has(provider)) return { price: ZERO_PRICE, source: "self-hosted" };
  if (provider === "openrouter" && model.endsWith(":free")) return { price: ZERO_PRICE, source: "free-model" };

  const key = `${provider}:${model}`;
  const fromEnv = envTextPrice(key, provider);
  if (fromEnv) return { price: fromEnv, source: "env" };

  const fromTable = TEXT_MODEL_PRICES[key];
  if (fromTable) return { price: fromTable, source: "table" };

  return { price: UNPRICED_TEXT_PRICE, source: "unpriced" };
}

export function estimateTextCostUsd(input: {
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}): number {
  const { price } = resolveTextPrice(input.provider, input.model);
  const inputTokens = Math.max(0, input.inputTokens ?? 0);
  const outputTokens = Math.max(0, input.outputTokens ?? 0);
  return (inputTokens / 1_000_000) * price.inputPerMillionUsd + (outputTokens / 1_000_000) * price.outputPerMillionUsd;
}

export function estimateImageCostUsd(input: { provider: string; model: string; imageCount: number }): number {
  const key = `${input.provider}:${input.model}`;
  const envPrice = key === "google:imagen-4.0-fast-generate-001" ? parseUsdEnv("PRICE_IMAGEN_4_FAST_PER_IMAGE_USD") : undefined;
  const perImage = envPrice ?? IMAGE_MODEL_PRICES[key] ?? UNPRICED_IMAGE_PRICE_USD;
  return Math.max(0, input.imageCount) * perImage;
}

export type TextPriceRule =
  | { kind: "zero-provider"; providers: readonly string[] }
  | { kind: "zero-suffix"; provider: string; suffix: string }
  | { kind: "model"; provider: string; model: string; price: TextPrice }
  | { kind: "provider"; provider: string; price: TextPrice };

/**
 * resolveTextPrice as an ordered list of rules, for pricing saved rows in SQL. Rows that do not
 * match a rule fall back to UNPRICED_TEXT_PRICE, as in resolveTextPrice.
 */
export function textPriceRules(): TextPriceRule[] {
  const rules: TextPriceRule[] = [
    { kind: "zero-provider", providers: SELF_HOSTED_PROVIDERS },
    { kind: "zero-suffix", provider: "openrouter", suffix: ":free" },
  ];
  for (const key of new Set([...Object.keys(ENV_TEXT_PRICES), ...Object.keys(TEXT_MODEL_PRICES)])) {
    const sep = key.indexOf(":");
    const provider = key.slice(0, sep);
    const model = key.slice(sep + 1);
    const { price, source } = resolveTextPrice(provider, model);
    if (source === "env" || source === "table") rules.push({ kind: "model", provider, model, price });
  }
  const openrouter = envTextPrice("openrouter:*", "openrouter");
  if (openrouter) rules.push({ kind: "provider", provider: "openrouter", price: openrouter });
  return rules;
}

/** Image price per `${provider}:${model}` key, env override included. */
export function imagePriceEntries(): Array<{ provider: string; model: string; perImageUsd: number }> {
  return Object.keys(IMAGE_MODEL_PRICES).map((key) => {
    const sep = key.indexOf(":");
    const provider = key.slice(0, sep);
    const model = key.slice(sep + 1);
    return { provider, model, perImageUsd: estimateImageCostUsd({ provider, model, imageCount: 1 }) };
  });
}
