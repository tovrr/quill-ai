import { checkRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";

/**
 * One run of a workflow at a time, whoever starts it: the cron or "Run now". A double click, a
 * second tab, or a click during the scheduled run must not call and bill the model twice.
 *
 * The slot lasts longer than one run (WORKFLOW_MODEL_TIMEOUT_MS, and the 90 s of the "Run now"
 * route), so a run in progress never loses it. A slot that was not given back (instance stopped)
 * frees itself after this long.
 */
const RUN_SLOT_MS = 120_000;

const slotKey = (workflowId: string) => `autopilot:running:workflow:${workflowId}`;

export function takeRunSlot(workflowId: string) {
  return checkRateLimit({ key: slotKey(workflowId), max: 1, windowMs: RUN_SLOT_MS });
}

export function releaseRunSlot(workflowId: string): Promise<void> {
  return releaseRateLimit(slotKey(workflowId));
}
