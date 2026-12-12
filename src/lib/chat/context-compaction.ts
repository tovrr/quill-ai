/**
 * Context compaction for the chat route.
 *
 * The chat route sends the whole conversation to the model on every request. A long
 * conversation costs more on every turn and can overflow the model's context window.
 * When the estimated input goes over the budget for the user's tier and mode
 * (`getContextTokenBudget` in `token-budgets.ts`), the oldest turns are replaced by a
 * short deterministic summary: one line per message, cut to a fixed length. No model
 * call is made, so the compaction costs nothing and gives the same output for the same
 * input.
 *
 * Rules:
 * - Leading system messages are always kept.
 * - The conversation is split into turns; a turn starts at a user message and holds the
 *   assistant and tool messages that follow it, so a tool call is never separated from
 *   its result.
 * - The most recent turns are always kept whole (`minRecentTurns`); older turns are kept
 *   from the newest back while they fit, and the rest is summarised.
 * - The summary is prepended to the first kept user message, so the roles still
 *   alternate as the providers expect.
 * - Under budget, the messages are returned untouched (same array).
 *
 * The module is pure and imports types only; the tests need no mock.
 */

import type { ModelMessage } from "ai";

/** Tokens counted for an image or a file, whatever its size: its bytes are not text. */
export const ATTACHMENT_TOKEN_ESTIMATE = 1_000;
/** Overhead counted for each message (role, separators). */
const MESSAGE_OVERHEAD_TOKENS = 4;
/** Characters kept from one message in the summary. */
export const SUMMARY_SNIPPET_CHARS = 240;
/** Maximum size of the whole summary, in characters. */
export const SUMMARY_MAX_CHARS = 4_000;
/** Turns always kept whole: the current user turn and the exchange before it. */
export const DEFAULT_MIN_RECENT_TURNS = 2;

export type CompactionOptions = {
  /** Budget for the input messages, in estimated tokens. */
  maxInputTokens: number;
  /** Most recent turns kept whole whatever their size. Default 2. */
  minRecentTurns?: number;
};

export type CompactionStats = {
  compacted: boolean;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  /** Messages replaced by the summary. */
  summarizedMessages: number;
  /** Turns replaced by the summary. */
  summarizedTurns: number;
};

export type CompactionResult = {
  messages: ModelMessage[];
  /**
   * The summary block put in the first kept user message, or null when nothing was
   * compacted. It carries message text: never log it (log `stats`).
   */
  summary: string | null;
  stats: CompactionStats;
};

/** Rough token count: four characters a token, attachments at a fixed cost. */
export function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

type AnyPart = { type?: unknown; [key: string]: unknown };

function partTokens(part: AnyPart): number {
  switch (part.type) {
    case "text":
    case "reasoning":
      return estimateTextTokens(typeof part.text === "string" ? part.text : "");
    case "image":
    case "file":
    case "reasoning-file":
      return ATTACHMENT_TOKEN_ESTIMATE;
    case "tool-call":
      return estimateTextTokens(String(part.toolName ?? "") + safeStringify(part.input));
    case "tool-result":
      return estimateTextTokens(String(part.toolName ?? "") + safeStringify(part.output));
    default:
      return estimateTextTokens(safeStringify(part));
  }
}

export function estimateMessageTokens(message: ModelMessage): number {
  const content = message.content as unknown;
  if (typeof content === "string") return MESSAGE_OVERHEAD_TOKENS + estimateTextTokens(content);
  if (!Array.isArray(content)) return MESSAGE_OVERHEAD_TOKENS;
  let total = MESSAGE_OVERHEAD_TOKENS;
  for (const part of content) {
    if (part && typeof part === "object") total += partTokens(part as AnyPart);
  }
  return total;
}

export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  let total = 0;
  for (const message of messages) total += estimateMessageTokens(message);
  return total;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** One line of the summary for one message, or null when the message says nothing. */
export function summarizeMessage(message: ModelMessage): string | null {
  const label =
    message.role === "user"
      ? "User"
      : message.role === "assistant"
        ? "Assistant"
        : message.role === "tool"
          ? "Tool"
          : "System";
  const content = message.content as unknown;
  const pieces: string[] = [];

  if (typeof content === "string") {
    if (content.trim()) pieces.push(collapse(content));
  } else if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const raw of content) {
      if (!raw || typeof raw !== "object") continue;
      const part = raw as AnyPart;
      switch (part.type) {
        case "text":
          if (typeof part.text === "string" && part.text.trim()) texts.push(collapse(part.text));
          break;
        case "image":
          pieces.push("[image]");
          break;
        case "file":
          pieces.push(typeof part.filename === "string" && part.filename ? `[file ${part.filename}]` : "[file]");
          break;
        case "tool-call":
          pieces.push(`[called tool ${String(part.toolName ?? "unknown")}]`);
          break;
        case "tool-result":
          pieces.push(`[result of tool ${String(part.toolName ?? "unknown")}]`);
          break;
        default:
          // Reasoning and provider-specific parts are not carried into the summary.
          break;
      }
    }
    if (texts.length > 0) pieces.unshift(texts.join(" "));
  }

  if (pieces.length === 0) return null;
  return `${label}: ${clip(pieces.join(" "), SUMMARY_SNIPPET_CHARS)}`;
}

/**
 * The summary block for the given messages, within SUMMARY_MAX_CHARS. When the lines
 * do not all fit, the newest are kept and the number of omitted lines is stated.
 */
export function buildCompactionSummary(messages: readonly ModelMessage[]): string {
  const lines = messages.map(summarizeMessage).filter((line): line is string => line !== null);
  const header =
    `<compacted-history messages="${messages.length}">\n` +
    "Earlier part of this conversation, shortened automatically to fit the context window. " +
    "Each line is the start of one message; the full text was not kept.\n";
  const footer = "</compacted-history>";

  const kept: string[] = [];
  // Room is kept for the "(N earlier lines omitted)" line.
  let size = header.length + footer.length + 40;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const cost = lines[i].length + 1;
    if (size + cost > SUMMARY_MAX_CHARS) break;
    kept.unshift(lines[i]);
    size += cost;
  }
  const omitted = lines.length - kept.length;
  const omittedLine = omitted > 0 ? `(${omitted} earlier lines omitted)\n` : "";
  const body = kept.length > 0 ? `${kept.join("\n")}\n` : "";
  return `${header}${omittedLine}${body}${footer}`;
}

/** Splits messages into turns; a turn starts at each user message. */
export function splitIntoTurns(messages: readonly ModelMessage[]): ModelMessage[][] {
  const turns: ModelMessage[][] = [];
  let current: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role === "user" && current.length > 0) {
      turns.push(current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) turns.push(current);
  return turns;
}

function prependSummary(message: ModelMessage, summary: string): ModelMessage {
  if (message.role !== "user") return message;
  const content = message.content;
  if (typeof content === "string") {
    return { ...message, content: `${summary}\n\n${content}` };
  }
  // Providers join text parts without a separator: the blank line belongs to the part.
  return { ...message, content: [{ type: "text", text: `${summary}\n\n` }, ...content] };
}

/**
 * Compacts the conversation when it is over budget. Returns the messages to send to the
 * model and counts for the log; the counts carry no message content.
 */
export function compactConversation(
  messages: ModelMessage[],
  options: CompactionOptions,
): CompactionResult {
  const before = estimateMessagesTokens(messages);
  const unchanged: CompactionResult = {
    messages,
    summary: null,
    stats: {
      compacted: false,
      estimatedTokensBefore: before,
      estimatedTokensAfter: before,
      summarizedMessages: 0,
      summarizedTurns: 0,
    },
  };

  const budget = Math.max(0, Math.floor(options.maxInputTokens));
  if (before <= budget) return unchanged;

  let leadingCount = 0;
  while (leadingCount < messages.length && messages[leadingCount].role === "system") leadingCount += 1;
  const leading = messages.slice(0, leadingCount);
  const turns = splitIntoTurns(messages.slice(leadingCount));

  const minRecent = Math.max(1, Math.floor(options.minRecentTurns ?? DEFAULT_MIN_RECENT_TURNS));
  if (turns.length <= minRecent) return unchanged;

  // Room for the summary is reserved before older turns are kept.
  const summaryReserve = MESSAGE_OVERHEAD_TOKENS + estimateTextTokens("x".repeat(SUMMARY_MAX_CHARS));
  let used = estimateMessagesTokens(leading) + summaryReserve;
  let firstKept = turns.length - minRecent;
  for (let i = firstKept; i < turns.length; i += 1) used += estimateMessagesTokens(turns[i]);

  while (firstKept > 0) {
    const candidate = estimateMessagesTokens(turns[firstKept - 1]);
    if (used + candidate > budget) break;
    used += candidate;
    firstKept -= 1;
  }

  // Every turn after the first starts at a user message, which carries the summary.
  if (firstKept === 0) return unchanged;

  const dropped = turns.slice(0, firstKept).flat();
  const keptTurns = turns.slice(firstKept);
  const summary = buildCompactionSummary(dropped);
  const [firstTurn, ...otherTurns] = keptTurns;
  const [firstMessage, ...restOfFirstTurn] = firstTurn;

  const result: ModelMessage[] = [
    ...leading,
    prependSummary(firstMessage, summary),
    ...restOfFirstTurn,
    ...otherTurns.flat(),
  ];

  return {
    messages: result,
    summary,
    stats: {
      compacted: true,
      estimatedTokensBefore: before,
      estimatedTokensAfter: estimateMessagesTokens(result),
      summarizedMessages: dropped.length,
      summarizedTurns: firstKept,
    },
  };
}

const SUMMARY_LINE = /^(User|Assistant|Tool|System): (.*)$/;

/**
 * The summary with the text of each line passed through `sanitizeLine`, and its own
 * structure kept: the tags, the header, one line per message and the role labels.
 * Used where messages are sanitized before the model sees them (the two-pass builder):
 * sanitizing the whole block would strip the tags, the labels and the line breaks.
 */
export function sanitizeCompactionSummary(summary: string, sanitizeLine: (text: string) => string): string {
  return summary
    .split("\n")
    .map((line, index, lines) => {
      // The two header lines and the closing tag are written by buildCompactionSummary.
      if (index < 2 || index === lines.length - 1) return line;
      if (/^\(\d+ earlier lines omitted\)$/.test(line)) return line;
      const match = SUMMARY_LINE.exec(line);
      if (!match) return sanitizeLine(line);
      return `${match[1]}: ${sanitizeLine(match[2])}`;
    })
    .join("\n");
}

/**
 * Sanitizes messages for a prompt while keeping the compaction summary readable.
 * `summary` must be the one `compactConversation` returned for these messages: it is
 * matched exactly, at the start of the first user message, so text a user wrote that
 * looks like a summary is sanitized like any other text. String contents go through
 * `sanitize`; the summary part of an array content keeps its structure, and the other
 * parts are left as they are.
 */
export function sanitizeMessagesKeepingSummary(
  messages: readonly ModelMessage[],
  summary: string | null,
  sanitize: (text: string) => string,
): ModelMessage[] {
  const firstUser = messages.findIndex((m) => m.role === "user");
  return messages.map((message, index) => {
    const content = message.content as unknown;
    const carriesSummary = summary !== null && index === firstUser;

    if (typeof content === "string") {
      if (carriesSummary && content.startsWith(`${summary}\n\n`)) {
        const rest = content.slice(summary.length + 2);
        return {
          ...message,
          content: `${sanitizeCompactionSummary(summary, sanitize)}\n\n${sanitize(rest)}`,
        } as ModelMessage;
      }
      return { ...message, content: sanitize(content) } as ModelMessage;
    }

    if (carriesSummary && Array.isArray(content)) {
      const [first, ...others] = content as AnyPart[];
      if (first && first.type === "text" && first.text === `${summary}\n\n`) {
        return {
          ...message,
          content: [{ ...first, text: `${sanitizeCompactionSummary(summary, sanitize)}\n\n` }, ...others],
        } as ModelMessage;
      }
    }

    return message;
  });
}
