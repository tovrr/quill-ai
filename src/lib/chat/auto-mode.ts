import { getDailyLimitForMode, type ChatMode } from "@/lib/chat/model-selection";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { countUserMessagesToday } from "@/lib/data/db-helpers";

/**
 * "auto" is what the client may send; the route turns it into one real ChatMode before the
 * access checks run, so entitlements, quotas, budgets, metrics and the stored message all see
 * fast, thinking or advanced, exactly as if the user had picked that mode.
 */
export type RequestedChatMode = ChatMode | "auto";

export type AutoModeSignals = {
  /** Text of the last user message. */
  text: string;
  /** The last user message carries files or images. */
  hasAttachments: boolean;
  /** The request asks for a page or app build (canvas build intent). */
  buildIntent: boolean;
};

export type AutoModeContext = {
  /** Same rule as the access gate: a signed-in account with paid access. Guests are never paid. */
  canUsePaidModes: boolean;
  /** User messages already sent today, for accounts; undefined for guests. */
  usedToday?: number;
};

export type AutoModeDecision = {
  mode: ChatMode;
  /** The mode the message itself called for, before entitlement and quota. */
  preferred: ChatMode;
  reason:
    | "not_entitled"
    | "build"
    | "long_input"
    | "reasoning"
    | "attachments"
    | "simple"
    | "quota_fallback";
};

const LONG_INPUT_CHARS = 1_500;
const MEDIUM_INPUT_CHARS = 400;

// Words that usually mean the answer needs reasoning rather than recall (English and French).
// Letter-aware boundaries: \b treats accented letters as non-word characters.
const REASONING_PATTERN =
  /(?<!\p{L})(analy[sz]e|analyse[rz]?|compare[rz]?|comparison|debug|d[ée]bogue[rz]?|refactor|architecture|trade-?offs?|strategy|strat[ée]gie|planning|plan|planifie[rz]?|step[- ]by[- ]step|[ée]tape par [ée]tape|prove|d[ée]montre[rz]?|calculate|calcule[rz]?|optimi[sz]e[rz]?|why|pourquoi|evaluate|[ée]value[rz]?|review|audit)(?!\p{L})/iu;

// Code or an error dump: fenced blocks, stack traces, function signatures. Plain words such as
// "class" or "import" are left out on purpose, they are common in prose.
const CODE_PATTERN = /```|\b(stack trace|traceback|TypeError|SyntaxError|ReferenceError|Exception)\b|\bfunction\s*\w*\s*\(|\bdef\s+\w+\s*\(|=>/;

/** Which mode the message calls for, ignoring entitlement and quota. Deterministic, no model call. */
export function preferredModeFor(signals: AutoModeSignals): Pick<AutoModeDecision, "preferred" | "reason"> {
  const text = signals.text.trim();
  if (signals.buildIntent) return { preferred: "advanced", reason: "build" };
  if (text.length > LONG_INPUT_CHARS) return { preferred: "advanced", reason: "long_input" };
  if (REASONING_PATTERN.test(text) || CODE_PATTERN.test(text)) return { preferred: "thinking", reason: "reasoning" };
  if (signals.hasAttachments) return { preferred: "thinking", reason: "attachments" };
  if (text.length > MEDIUM_INPUT_CHARS) return { preferred: "thinking", reason: "long_input" };
  return { preferred: "fast", reason: "simple" };
}

// Modes from most to least capable. The daily limits are not in this order (by default fast=80,
// thinking=40, advanced=120) and the counter is shared, so a fallback must try every mode the
// plan allows, not only the cheaper ones.
const MODES_BY_CAPABILITY: ChatMode[] = ["advanced", "thinking", "fast"];

/**
 * Order in which Auto tries the modes: the preferred one, then the less capable ones (closest
 * first), then the more capable ones (closest first).
 */
export function fallbackOrderFor(preferred: ChatMode): ChatMode[] {
  const index = MODES_BY_CAPABILITY.indexOf(preferred);
  const lower = MODES_BY_CAPABILITY.slice(index + 1);
  const higher = MODES_BY_CAPABILITY.slice(0, index).reverse();
  return [preferred, ...lower, ...higher];
}

/**
 * Picks the mode for an "auto" request. Never returns a mode the account may not use: without
 * paid access it is always "fast", like the access gate. With paid access, when the preferred
 * mode has reached its daily limit, it tries every other mode the plan allows that still has
 * room, so Auto does not refuse a message that another mode could still answer. When every
 * mode is spent it keeps the preferred one and the access gate answers with its usual quota error.
 */
export function chooseAutoMode(
  signals: AutoModeSignals,
  context: AutoModeContext,
  dailyLimitForMode: (mode: ChatMode) => number = getDailyLimitForMode,
): AutoModeDecision {
  const { preferred, reason } = preferredModeFor(signals);

  if (!context.canUsePaidModes) {
    return { mode: "fast", preferred, reason: preferred === "fast" ? reason : "not_entitled" };
  }

  if (context.usedToday === undefined) return { mode: preferred, preferred, reason };

  for (const candidate of fallbackOrderFor(preferred)) {
    if (context.usedToday < dailyLimitForMode(candidate)) {
      return { mode: candidate, preferred, reason: candidate === preferred ? reason : "quota_fallback" };
    }
  }

  return { mode: preferred, preferred, reason };
}

export function isAutoMode(value: unknown): value is "auto" {
  return value === "auto";
}

type ResolveAutoModeInput = {
  userId: string;
  userEmail: string;
  /** False for guests, as in the route. */
  shouldPersist: boolean;
  signals: AutoModeSignals;
};

/**
 * Reads what chooseAutoMode needs for this account. Guests need no lookup: they only get
 * "fast". The lookups are the ones the access gate makes right after, read-only here.
 */
export async function resolveAutoMode(input: ResolveAutoModeInput): Promise<AutoModeDecision> {
  if (!input.shouldPersist) {
    return chooseAutoMode(input.signals, { canUsePaidModes: false });
  }

  const entitlement = await resolveUserEntitlements({ userId: input.userId, email: input.userEmail });
  const canUsePaidModes = Boolean(entitlement?.canUsePaidModes);
  const usedToday = canUsePaidModes ? await countUserMessagesToday(input.userId) : undefined;
  return chooseAutoMode(input.signals, { canUsePaidModes, usedToday });
}
