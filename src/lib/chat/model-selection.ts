import { google } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import { getBestFreeModel } from "@/lib/models/openrouter";

export type ChatMode = "fast" | "thinking" | "advanced";

export type ResolvedModel = {
  model: ReturnType<typeof google> | ReturnType<typeof openrouter>;
  provider: "google" | "openrouter" | "apex" | "hermes";
  modelId: string;
};

const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const OPENROUTER_FALLBACK_FREE_MODEL = "google/gemma-3-27b-it:free";
const AI_GATEWAY_BASE_URL = process.env.AI_GATEWAY_BASE_URL ?? "https://ai-gateway.vercel.sh/v1";
const AI_GATEWAY_MODEL_PREFIX = process.env.AI_GATEWAY_MODEL_PREFIX ?? "";
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const AI_GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY;
const AI_GATEWAY_ENABLED = Boolean(AI_GATEWAY_API_KEY);
const APEX_CHAT_ENABLED = process.env.APEX_CHAT_ENABLED === "true";
const APEX_BASE_URL = process.env.APEX_BASE_URL?.replace(/\/$/, "") ?? "";
const APEX_API_KEY = (process.env.APEX_API_KEY ?? process.env.APEX_SECRET_KEY)?.trim() ?? "";
const APEX_MODEL_ID = process.env.APEX_MODEL ?? "apex:fast";

// Hermes provider (ROADMAP.md Track C.1) -- ships as a safe, inert skeleton only. There is
// no live Hermes chat-completions endpoint reachable from Vercel today (confirmed with the
// user 2026-08-14: "guvenli bir iskelet" -- a safe skeleton, not a real integration), so this
// stays double-gated and defaults to fully off:
//   1. HERMES_CHAT_ENABLED must be explicitly "true" (mirrors APEX_CHAT_ENABLED's pattern)
//   2. HERMES_BASE_URL must be set to an actual OpenAI-compatible /v1 endpoint
// With both unset (the default), none of this code runs and behavior for existing
// Gemini/OpenRouter/Apex users is byte-for-byte unchanged. Do NOT flip HERMES_CHAT_ENABLED
// to true without first confirming a real, internet-reachable Hermes endpoint exists --
// see the Apex incident (2026-08-13) where an enabled-but-unreachable provider silently
// broke the entire chat feature for every mode/user until diagnosed.
const HERMES_CHAT_ENABLED = process.env.HERMES_CHAT_ENABLED === "true";
const HERMES_BASE_URL = process.env.HERMES_BASE_URL?.replace(/\/$/, "") ?? "";
const HERMES_API_KEY = (process.env.HERMES_API_KEY ?? "").trim();
const HERMES_MODEL_ID = process.env.HERMES_MODEL ?? "hermes:default";

const openrouter = createOpenAI({
  apiKey: AI_GATEWAY_ENABLED ? AI_GATEWAY_API_KEY : OPENROUTER_API_KEY,
  baseURL: AI_GATEWAY_ENABLED ? AI_GATEWAY_BASE_URL : OPENROUTER_DEFAULT_BASE_URL,
});

const apex = createOpenAI({
  apiKey: APEX_API_KEY || "missing-apex-api-key",
  baseURL: APEX_BASE_URL ? `${APEX_BASE_URL}/v1` : "https://invalid.local/v1",
});

const hermes = createOpenAI({
  apiKey: HERMES_API_KEY || "missing-hermes-api-key",
  baseURL: HERMES_BASE_URL ? `${HERMES_BASE_URL}/v1` : "https://invalid.local/v1",
});

// Tier IDs can be overridden per tier via env vars without a code change (read at start: redeploy to apply).
const FAST_MODEL_ID = process.env.FAST_MODEL_OVERRIDE ?? "gemini-2.5-flash-lite";
const THINKING_MODEL_ID = process.env.THINKING_MODEL_OVERRIDE ?? "gemini-3.5-flash-lite";
const ADVANCED_MODEL_ID = process.env.ADVANCED_MODEL_OVERRIDE ?? "gemini-4-hydrogen";
const OPENROUTER_FAST_ENABLED = process.env.OPENROUTER_FAST_ENABLED === "true";

/**
 * Gemini 4 Hydrogen and Gemini Helium think at "high" unless told otherwise; 3.8 Flash, the previous
 * model of the Pro mode, at "medium". Thinking is billed as output and takes its share of the time
 * limits (DRAFT_MS in two-pass-builder.ts), so the Pro mode sets the level here. A model not listed keeps
 * Google's own default: ADVANCED_MODEL_OVERRIDE=gemini-3.8-flash is exactly the previous behaviour.
 */
const THINKING_LEVELS: Readonly<Record<string, "low" | "medium" | "high">> = {
  "gemini-4-hydrogen": "medium",
  "gemini-helium": "medium",
};

function googleModel(modelId: string): ReturnType<typeof google> {
  const thinkingLevel = THINKING_LEVELS[modelId];
  if (!thinkingLevel) return google(modelId);
  return wrapLanguageModel({
    model: google(modelId),
    middleware: defaultSettingsMiddleware({
      settings: { providerOptions: { google: { thinkingConfig: { thinkingLevel } } } },
    }),
  });
}

/** Fixed, unlike the tiers: the price and the "no thinking" setting of canvas-intent.ts are for this model. */
const INTENT_MODEL_ID: string = "gemini-2.5-flash-lite";

/**
 * The small model that answers one-word questions about a message. Null without a Google key, and
 * when the chat runs on Apex or Hermes: a message meant for our own hardware is not sent to Google.
 */
export function resolveIntentModel(): ResolvedModel | null {
  if (APEX_CHAT_ENABLED || HERMES_CHAT_ENABLED || !process.env.GOOGLE_GENERATIVE_AI_API_KEY) return null;
  return { model: google(INTENT_MODEL_ID), provider: "google", modelId: INTENT_MODEL_ID };
}

function mapModelIdForGateway(modelId: string): string {
  if (!AI_GATEWAY_ENABLED || !AI_GATEWAY_MODEL_PREFIX) return modelId;
  return `${AI_GATEWAY_MODEL_PREFIX}${modelId}`;
}

async function resolveFastOpenRouterModelId(): Promise<string> {
  const override = process.env.OPENROUTER_FREE_MODEL;
  if (override) return mapModelIdForGateway(override);

  if (!OPENROUTER_API_KEY) {
    return mapModelIdForGateway(OPENROUTER_FALLBACK_FREE_MODEL);
  }

  const model = await getBestFreeModel(OPENROUTER_API_KEY);
  return mapModelIdForGateway(model);
}

function canUseOpenRouterPath(preferVision: boolean): boolean {
  if (preferVision) return false;
  return Boolean(OPENROUTER_API_KEY || AI_GATEWAY_API_KEY);
}

export function getDailyLimitForMode(mode: ChatMode): number {
  const free = Number(process.env.FREE_DAILY_MESSAGES ?? "80");
  const think = Number(process.env.THINK_DAILY_MESSAGES ?? "40");
  const pro = Number(process.env.PRO_DAILY_MESSAGES ?? "120");

  switch (mode) {
    case "fast":
      return free;
    case "thinking":
      return think;
    default:
      return pro;
  }
}

export async function resolveModelForMode(mode: ChatMode, preferVision: boolean): Promise<ResolvedModel> {
  if (APEX_CHAT_ENABLED) {
    if (!APEX_BASE_URL || !APEX_API_KEY) {
      throw new Error("APEX_CHAT_ENABLED=true requires APEX_BASE_URL and APEX_API_KEY (or APEX_SECRET_KEY)");
    }

    return {
      model: apex.chat(APEX_MODEL_ID as never),
      provider: "apex",
      modelId: APEX_MODEL_ID,
    };
  }

  if (HERMES_CHAT_ENABLED) {
    if (!HERMES_BASE_URL || !HERMES_API_KEY) {
      throw new Error("HERMES_CHAT_ENABLED=true requires HERMES_BASE_URL and HERMES_API_KEY");
    }

    return {
      model: hermes.chat(HERMES_MODEL_ID as never),
      provider: "hermes",
      modelId: HERMES_MODEL_ID,
    };
  }

  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  // Reliability-first strategy:
  // - Default fast mode to Gemini unless OpenRouter fast is explicitly enabled.
  // - If Google key is unavailable, still fall back to OpenRouter as last resort.
  if (mode === "fast") {
    if (OPENROUTER_FAST_ENABLED && canUseOpenRouterPath(preferVision)) {
      const freeModel = await resolveFastOpenRouterModelId();
      return {
        model: openrouter(freeModel),
        provider: "openrouter",
        modelId: freeModel,
      };
    }

    if (key) {
      return {
        model: google(FAST_MODEL_ID),
        provider: "google",
        modelId: FAST_MODEL_ID,
      };
    }

    // Last resort, files or not: the chat route refuses what this model cannot read.
    if (canUseOpenRouterPath(false)) {
      const freeModel = await resolveFastOpenRouterModelId();
      return {
        model: openrouter(freeModel),
        provider: "openrouter",
        modelId: freeModel,
      };
    }

    throw new Error("No model provider configured for fast mode. Set GOOGLE_GENERATIVE_AI_API_KEY, OPENROUTER_API_KEY, or AI_GATEWAY_API_KEY.");
  }

  if (!key) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is not set (required for Think/Pro)");

  switch (mode) {
    case "thinking":
      return {
        model: google(THINKING_MODEL_ID),
        provider: "google",
        modelId: THINKING_MODEL_ID,
      };
    default:
      return {
        model: googleModel(ADVANCED_MODEL_ID),
        provider: "google",
        modelId: ADVANCED_MODEL_ID,
      };
  }
}
