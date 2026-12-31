/**
 * A finished Next.js creation starts in Live Preview by itself, and the error of its code goes back
 * to the builder. Paid accounts only.
 *
 * The cost of one creation is bounded here: one preview that stays open, one failed start before
 * each repair, and the repairs, each stopped by the builder at AUTO_REPAIR_MAX_USD.
 */

import { isPreviewErrorRequest } from "@/lib/builder/preview-error";

/** The off switch, for the screen and the server. */
export const AUTO_RUN_ENABLED: boolean = true;

export const AUTO_REPAIRS_MAX = 2;

/** The most one creation may cost, in US dollars. */
export const AUTO_RUN_MAX_USD = 0.11;

/** E2B, 2 vCPU and 2 GiB, read on 2026-12-27: https://e2b.dev/pricing */
export const PREVIEW_USD_PER_SECOND = 0.000037;
/** How long a preview stays open. */
export const PREVIEW_LIFETIME_SECONDS = 300;
/** How long a preview waits once its Canvas is closed: on a phone, reading the chat closes the Canvas. */
export const CLOSED_CANVAS_SECONDS = 120;
/** A start that failed: the time limit of the preview route (maxDuration). */
export const FAILED_START_SECONDS = 90;

/** What is left for each repair once the previews are paid. */
export const AUTO_REPAIR_MAX_USD =
  (AUTO_RUN_MAX_USD - PREVIEW_USD_PER_SECOND * (PREVIEW_LIFETIME_SECONDS + AUTO_REPAIRS_MAX * FAILED_START_SECONDS)) /
  AUTO_REPAIRS_MAX;

export const AUTO_RUN_REFUSED_TEXT = "Automatic preview and repair are not available for this creation." as const;

/** The repairs asked in a row at the end of a chat, by Nirlo or with the button. */
export function repairsInARow(messages: readonly { role: string; content: string }[]): number {
  const questions = messages.filter((message) => message.role === "user");
  const other = questions.findLastIndex((message) => !isPreviewErrorRequest(message.content));
  return questions.length - 1 - other;
}

/** Whether the server may answer a repair that no one asked for. The last message is the request. */
export function allowsAutoRepair(input: {
  messages: readonly { role: string; content: string }[];
  hasPaidAccess: boolean;
}): boolean {
  const repairs = repairsInARow(input.messages);
  return AUTO_RUN_ENABLED && input.hasPaidAccess && repairs >= 1 && repairs <= AUTO_REPAIRS_MAX;
}
