import type { LanguageModelUsage, ModelMessage } from "ai";
import { EXPECTED_OUTPUT_TOKENS } from "@/lib/chat/budget-reservations";
import { estimateMessagesTokens, estimateTextTokens } from "@/lib/chat/context-compaction";
import type { ChatMode } from "@/lib/chat/model-selection";

/** Ends a model call at `until` (ms), or as soon as one of `stops` does. Undefined when nothing can end it. */
export function callSignal(until: number, ...stops: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const signals = stops.filter((signal) => signal !== undefined);
  if (until !== Infinity) signals.push(AbortSignal.timeout(Math.max(1, until - Date.now())));
  return signals.length > 0 ? AbortSignal.any(signals) : undefined;
}

type Tokens = Pick<LanguageModelUsage, "inputTokens" | "outputTokens" | "totalTokens">;

/**
 * What a call that was cut is counted for: the provider reports no usage for it. Its input, and at
 * least the output expected of a call, because thinking is not in the text. `done` holds the usage
 * of the steps that ended before the cut.
 */
export function estimateCutUsage(input: {
  system?: string;
  messages?: readonly ModelMessage[];
  /** What the call wrote before the cut. */
  text: string;
  mode: ChatMode;
  done?: readonly Tokens[];
}): { inputTokens: number; outputTokens: number; totalTokens: number } {
  let inputTokens = estimateTextTokens(input.system ?? "") + estimateMessagesTokens(input.messages ?? []);
  let outputTokens = Math.max(estimateTextTokens(input.text), EXPECTED_OUTPUT_TOKENS[input.mode]);
  for (const step of input.done ?? []) {
    inputTokens += step.inputTokens ?? 0;
    outputTokens += step.outputTokens ?? 0;
  }
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}
