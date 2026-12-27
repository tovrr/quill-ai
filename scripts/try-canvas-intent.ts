/**
 * Compares the word rule and the small model on the example sentences, with real calls.
 * Run it before NIRLO_CANVAS_INTENT_MODEL_ENABLED is turned on:
 *
 *   GOOGLE_GENERATIVE_AI_API_KEY=... npx tsx scripts/try-canvas-intent.ts
 *
 * It touches no database, and costs a few cents at most.
 */
import { asksForCanvas, detectBuildIntent } from "@/lib/chat/build-intent";
import { INTENT_TIMEOUT_MS, askIntentModel, isAmbiguous } from "@/lib/chat/canvas-intent";
import { resolveIntentModel } from "@/lib/chat/model-selection";
import { estimateTextCostUsd } from "@/lib/observability/model-prices";
import {
  DEFECTS,
  EDITS,
  FOR_THE_CANVAS,
  NOT_DEFECTS,
  NOT_EDITS,
  NOT_FOR_THE_CANVAS,
  PAGES,
  RULE_MISSES,
  TEXTS,
} from "../test/helpers/build-intent-sentences";

type Kind = "chat" | "build" | "text";
type Example = { text: string; open?: "page"; expected: Kind | "canvas" };

const examples: Example[] = [
  ...TEXTS.map((text) => ({ text, expected: "chat" as const })),
  ...PAGES.map((text) => ({ text, expected: "build" as const })),
  ...DEFECTS.map((text) => ({ text, open: "page" as const, expected: "build" as const })),
  ...NOT_DEFECTS.map((text) => ({ text, open: "page" as const, expected: "chat" as const })),
  ...EDITS.map((text) => ({ text, open: "page" as const, expected: "build" as const })),
  ...NOT_EDITS.map((text) => ({ text, open: "page" as const, expected: "chat" as const })),
  ...FOR_THE_CANVAS.map((text) => ({ text, expected: "text" as const })),
  ...NOT_FOR_THE_CANVAS.map((text) => ({ text, expected: "chat" as const })),
  ...RULE_MISSES,
];

const kindOf = (intent: { build: boolean; textInCanvas: boolean }): Kind =>
  !intent.build ? "chat" : intent.textInCanvas ? "text" : "build";
const isRight = (kind: Kind, expected: Example["expected"]) =>
  expected === "canvas" ? kind !== "chat" : kind === expected;

async function main() {
  const resolved = resolveIntentModel();
  if (!resolved) throw new Error("Set GOOGLE_GENERATIVE_AI_API_KEY, and leave APEX_CHAT_ENABLED and HERMES_CHAT_ENABLED off.");

  let ruleRight = 0;
  // As in the chat: the model for an ambiguous message, the word rule for the others.
  let chatRight = 0;
  let notSent = 0;
  let failed = 0;
  let costUsd = 0;
  const times: number[] = [];
  const queue = [...examples];

  async function worker() {
    for (let example = queue.shift(); example; example = queue.shift()) {
      const { text, open, expected } = example;
      const rule = kindOf({ build: detectBuildIntent(text, open), textInCanvas: asksForCanvas(text) });
      if (isRight(rule, expected)) ruleRight += 1;
      if (!isAmbiguous(text, open)) {
        notSent += 1;
        if (isRight(rule, expected)) chatRight += 1;
        else console.log(`WRONG  expected ${expected}, not sent to the model, rule ${rule}: ${text}`);
        continue;
      }
      const startedAt = performance.now();
      try {
        // Longer than in the chat, to measure the slow answers too.
        const { intent, usage } = await askIntentModel(resolved!.model, text, open, 10_000);
        times.push(performance.now() - startedAt);
        costUsd += estimateTextCostUsd({ provider: resolved!.provider, model: resolved!.modelId, ...usage });
        const kind = intent ? kindOf(intent) : null;
        if (kind && isRight(kind, expected)) chatRight += 1;
        else console.log(`WRONG  expected ${expected}, model ${kind ?? "unreadable"}, rule ${rule}: ${text}`);
      } catch (error) {
        failed += 1;
        console.log(`FAILED ${error instanceof Error ? error.name : "error"}: ${text}`);
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));

  times.sort((a, b) => a - b);
  const at = (share: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0);
  console.log(`\nSentences: ${examples.length}`);
  console.log(`Word rule right: ${ruleRight}`);
  console.log(`With the small model right: ${chatRight} (not sent to it: ${notSent}, failed calls: ${failed})`);
  console.log(`Time: median ${at(0.5)} ms, 95 % under ${at(0.95)} ms, over ${INTENT_TIMEOUT_MS} ms: ${times.filter((ms) => ms > INTENT_TIMEOUT_MS).length}`);
  console.log(`Cost: $${costUsd.toFixed(5)}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
