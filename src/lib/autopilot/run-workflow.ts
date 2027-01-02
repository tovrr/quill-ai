/**
 * Autopilot workflow runner.
 *
 * Executes one workflow (due in the cron, or started with "Run now") directly with the AI
 * SDK, on behalf of the workflow's owner: the owner's token budget is checked, the result is saved in a chat that
 * belongs to the owner, and the usage is recorded against the owner. The runner never
 * throws; every failure comes back as a `failed` result with a readable reason.
 *
 * Two barriers sit in front of the model. An active workflow runs only under the tool
 * policy its owner approved (otherwise the run is `refused`, with 0 model and 0 tool
 * calls). A scheduled run whose budget cannot be checked, or that comes after the daily budget of the
 * site is spent, calls no model and is `deferred`: nobody watches it, unlike the chat. A workflow in observe mode runs as a dry run: it records what it would do and
 * executes no tool. Loop guards bound the steps of a run that has tools.
 */

import { generateText, stepCountIs } from "ai";
import { resolveModelForMode } from "@/lib/chat/model-selection";
import { checkTokenBudget } from "@/lib/chat/token-budgets";
import {
  EXPECTED_OUTPUT_TOKENS,
  estimateCallCostUsd,
  releaseBudget,
  reserveDollarBudget,
  type BudgetReservation,
} from "@/lib/chat/budget-reservations";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { createChat, saveMessage } from "@/lib/data/db-helpers";
import { recordModelUsage } from "@/lib/observability/metrics";
import { describeErrorForLog, isTimeoutOrAbort } from "@/lib/autopilot/errors";
import { buildLoopGuardMessage, createLoopGuard, type LoopStopReason } from "@/lib/agent/loop-guards";
import {
  autopilotIncompleteText,
  incompleteReason,
  logIncompleteAnswer,
  withNoticePart,
  type IncompleteReason,
} from "@/lib/agent/incomplete-answer";
import {
  buildAutopilotTools,
  refuseIfPolicyChanged,
  type PolicySource,
  type RecordedToolCall,
} from "@/lib/autopilot/tool-policy";

/** Workflows executed per cron invocation; the rest stay due for the next one. */
export const MAX_WORKFLOWS_PER_INVOCATION = 5;

/**
 * Per-workflow model timeout. MAX_WORKFLOWS_PER_INVOCATION * this value must stay
 * under the route's `maxDuration` (300 s) so one slow model cannot starve the run.
 */
export const WORKFLOW_MODEL_TIMEOUT_MS = 50_000;

/** The route a run came from, as the usage records name it. */
export type RunRoute = "/api/autopilot/cron" | "/api/autopilot/workflows/[workflowId]/run";

/** Model steps per run, when the run has tools. The loop guards can cut it shorter. */
export const AUTOPILOT_MAX_STEPS = 5;

/**
 * Model attempts per run. Only a technical problem gets a second one: a length limit or a
 * safety filter would stop the same prompt again. Both attempts share the run's timeout, and
 * the budgets are checked again before the second. The next try is the next scheduled run.
 */
export const AUTOPILOT_MAX_ATTEMPTS = 2;

/** Enough for a whole answer. The guide gives this number (src/lib/docs/guides.ts). */
export const SUMMARY_MAX_CHARS = 20_000;
const CHAT_TITLE_MAX_CHARS = 80;

export type WorkflowMode = "observe" | "active";

export type WorkflowRow = {
  id: string;
  userId: string;
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  /** Missing means "active": a row from before the column existed. */
  mode?: WorkflowMode;
  /** The tool-policy hash the owner approved; null or missing on a workflow that predates it. */
  policyHash?: string | null;
};

/** Why a run was refused or ended abnormally; stored on the run. */
export type RunReasonCode = "policy_changed" | "empty_response" | LoopStopReason | IncompleteReasonCode;

type IncompleteReasonCode = "incomplete_length" | "incomplete_filter" | "incomplete_error" | "incomplete_steps";

const INCOMPLETE_REASON_CODE: Readonly<Record<IncompleteReason, IncompleteReasonCode>> = {
  length: "incomplete_length",
  "content-filter": "incomplete_filter",
  error: "incomplete_error",
  "step-limit": "incomplete_steps",
};

export type WorkflowRunResult = {
  status: "success" | "failed" | "refused";
  mode: WorkflowMode;
  summary: string;
  chatId?: string;
  reasonCode?: RunReasonCode;
  /** Nothing was called, because of the budget check or the site's daily budget: the cron leaves the run due. */
  deferred?: "site_budget_reached" | "budget_unavailable";
  /** The tool calls the model made; in observe mode, the ones it would make. */
  toolCalls?: RecordedToolCall[];
};

function failed(
  summary: string,
  mode: WorkflowMode,
  extra: { reasonCode?: RunReasonCode; toolCalls?: RecordedToolCall[] } = {},
): WorkflowRunResult {
  return {
    status: "failed",
    mode,
    summary: summary.slice(0, 500),
    ...(extra.reasonCode ? { reasonCode: extra.reasonCode } : {}),
    ...(extra.toolCalls?.length ? { toolCalls: extra.toolCalls } : {}),
  };
}

/** Checks both budgets and reserves the cost of the model call. `refusal` says why one refuses it. */
async function reserveBudgets(
  userId: string,
  tier: "free" | "pro",
  prompt: string,
  model: { provider: string; modelId: string },
): Promise<{ refusal: string; siteLimit?: true } | { refusal: null; reservation: BudgetReservation | null; unverified: boolean }> {
  const budget = await checkTokenBudget(userId, tier, estimateTokens(prompt));
  if (!budget.allowed) return { refusal: `Token budget exhausted: ${budget.reason ?? "limit reached"}` };
  const costBudget = await reserveDollarBudget(
    userId,
    tier,
    estimateCallCostUsd({
      provider: model.provider,
      model: model.modelId,
      mode: "fast",
      inputTokens: estimateInputTokens(prompt),
    }),
  );
  return costBudget.allowed
    ? {
        refusal: null,
        reservation: costBudget.reservation,
        unverified: Boolean(budget.unverified || costBudget.unverified),
      }
    : { refusal: `Usage limit reached: ${costBudget.reason ?? "limit reached"}`, siteLimit: costBudget.siteLimit };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type StepUsage = { inputTokens?: number; outputTokens?: number };

/**
 * What a call that gave no answer is counted at: the real usage of the steps it finished, plus,
 * when the timeout cut it, the expected usage of the step in progress. That step sends again the
 * context of the one before it. Null when there is nothing to count.
 */
function unansweredCallUsage(steps: StepUsage[], prompt: string, timedOut: boolean) {
  if (!timedOut && steps.length === 0) return null;
  const last = steps.at(-1);
  const inputs = steps.map((step) => step.inputTokens ?? 0);
  const outputs = steps.map((step) => step.outputTokens ?? 0);
  if (timedOut) {
    inputs.push(Math.max(estimateInputTokens(prompt), (last?.inputTokens ?? 0) + (last?.outputTokens ?? 0)));
    outputs.push(EXPECTED_OUTPUT_TOKENS.fast);
  }
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return { inputTokens: sum(inputs), outputTokens: sum(outputs), ...(timedOut ? { estimated: true } : {}) };
}

function estimateInputTokens(prompt: string): number {
  return Math.ceil(prompt.length / 4);
}

// Same shape as the chat route's estimate for the fast mode: prompt size plus an
// expected answer, kept within a bounded range.
function estimateTokens(prompt: string): number {
  return Math.max(800, Math.min(12_000, estimateInputTokens(prompt) + 800));
}

// The workflow row carries no e-mail, so a paid plan granted only through
// PAID_USER_EMAILS resolves as free here (the stricter budget), except while its trial runs: the
// trial resolves as paid, and resolveBudgetPlan then gives it Pro's line.
async function resolveTier(userId: string): Promise<"free" | "pro"> {
  const entitlement = await resolveUserEntitlements({ userId });
  return entitlement.canUsePaidModes ? "pro" : "free";
}

export async function runWorkflow(
  workflow: WorkflowRow,
  policy: PolicySource = {},
  route: RunRoute = "/api/autopilot/cron",
): Promise<WorkflowRunResult> {
  const { userId } = workflow;
  const mode = workflow.mode ?? "active";
  const observe = mode === "observe";
  const toolCalls: RecordedToolCall[] = [];
  const unattended = route === "/api/autopilot/cron";
  let reservation: BudgetReservation | null = null;
  /** Saves the cost of a call that gave no answer; false when it cost nothing. Set while a call is running. */
  const openCall: { record: ((timedOut: boolean) => Promise<boolean>) | null } = { record: null };

  try {
    // An active workflow acts for its owner, so it runs only under the tool policy the
    // owner approved. An observe run executes no tool, so it runs under the current one.
    const refusal = await refuseIfPolicyChanged(workflow, policy);
    if (refusal) return refusal;

    const tier = await resolveTier(userId);
    const resolved = await resolveModelForMode("fast", false);
    const budget = await reserveBudgets(userId, tier, workflow.prompt, resolved);
    if (budget.refusal !== null) {
      // The limit of the whole site is not the owner's doing: a scheduled run waits for the next day.
      return { ...failed(budget.refusal, mode), ...(unattended && budget.siteLimit ? { deferred: "site_budget_reached" as const } : {}) };
    }
    reservation = budget.reservation;
    if (unattended && budget.unverified) {
      await releaseBudget(reservation);
      return { ...failed("The budget could not be checked.", mode), deferred: "budget_unavailable" };
    }

    const tools = buildAutopilotTools({ userId, tier, workflowId: workflow.id }, { observe, calls: toolCalls }, policy);
    const abortSignal = AbortSignal.timeout(WORKFLOW_MODEL_TIMEOUT_MS);
    const callModel = async () => {
      const guard = createLoopGuard({ label: "autopilot" });
      const finishedSteps: StepUsage[] = [];
      openCall.record = async (timedOut) => {
        const usage = unansweredCallUsage(finishedSteps, workflow.prompt, timedOut);
        if (!usage) return false;
        await recordModelUsage({
          userId,
          route,
          feature: "chat",
          mode: "fast",
          budgetTier: tier,
          provider: resolved.provider,
          model: resolved.modelId,
          usage,
          reservation,
        });
        return true;
      };
      const result = await generateText({
        model: resolved.model,
        system:
          "You are Nirlo running a scheduled Autopilot workflow for the user. " +
          "Carry out the instruction and reply with the finished result only: " +
          "no questions, no offers to continue, no mention of being scheduled. " +
          `Current date and time (UTC): ${new Date().toISOString()}.`,
        prompt: workflow.prompt,
        ...(tools
          ? {
              tools,
              stopWhen: [stepCountIs(AUTOPILOT_MAX_STEPS), guard.stopWhen],
              onStepFinish: (step) => {
                finishedSteps.push(step.usage);
                guard.onStepFinish(step);
              },
            }
          : {}),
        abortSignal,
      });
      openCall.record = null;
      const stopReason = guard.stopReason();
      const cut = stopReason
        ? null
        : incompleteReason({
            finishReason: result.finishReason,
            ...(tools ? { steps: result.steps.length, maxSteps: AUTOPILOT_MAX_STEPS } : {}),
          });
      return { result, stopReason, cut };
    };
    const recordUsage = (result: Awaited<ReturnType<typeof callModel>>["result"], chatId?: string) =>
      recordModelUsage({
        userId,
        chatId,
        route,
        feature: "chat",
        mode: "fast",
        budgetTier: tier,
        provider: resolved.provider,
        model: resolved.modelId,
        usage: result.totalUsage,
        providerMetadata: result.providerMetadata,
        reservation,
      });

    let attempt = 1;
    let outcome = await callModel();
    for (;;) {
      if (!outcome.cut) break;
      logIncompleteAnswer({
        source: "autopilot",
        reason: outcome.cut,
        provider: resolved.provider,
        model: resolved.modelId,
        step: `attempt-${attempt}`,
      });
      // A run that called a tool is not repeated: the tool may have acted already.
      if (outcome.cut !== "error" || attempt >= AUTOPILOT_MAX_ATTEMPTS || toolCalls.length > 0) break;
      // Recorded first, so the budget check below counts what this attempt cost.
      await recordUsage(outcome.result);
      attempt += 1;
      const retryBudget = await reserveBudgets(userId, tier, workflow.prompt, resolved);
      if (retryBudget.refusal !== null) {
        return failed(retryBudget.refusal, mode, { reasonCode: INCOMPLETE_REASON_CODE.error });
      }
      reservation = retryBudget.reservation;
      if (unattended && retryBudget.unverified) {
        await releaseBudget(reservation);
        return failed(autopilotIncompleteText(outcome.cut, false), mode, { reasonCode: INCOMPLETE_REASON_CODE.error });
      }
      outcome = await callModel();
    }

    const { result, stopReason, cut } = outcome;
    const text = result.text.trim();

    // A dry run leaves no chat behind: the run record is its output.
    let chatId: string | undefined;
    if (text && !observe) {
      try {
        const chat = await createChat(userId, `Autopilot: ${workflow.name}`.slice(0, CHAT_TITLE_MAX_CHARS));
        chatId = chat.id;
        await saveMessage({
          chatId,
          role: "assistant",
          ...withNoticePart(text, cut ? autopilotIncompleteText(cut, true) : null),
        });
      } catch (err) {
        // The run summary still carries the result; do not lose the usage record below.
        // The error message is left out: a failed insert's message carries the saved text.
        console.warn(
          JSON.stringify({
            event: "autopilot.run.persist_failed",
            workflowId: workflow.id,
            ...describeErrorForLog(err),
          }),
        );
      }
    }

    await recordUsage(result, chatId);

    if (cut) {
      // The notice comes first: the summary is cut to a fixed length.
      const notice = autopilotIncompleteText(cut, chatId !== undefined);
      return {
        status: "failed",
        mode,
        reasonCode: INCOMPLETE_REASON_CODE[cut],
        summary: (text ? `${notice}\n\n${text}` : notice).slice(0, SUMMARY_MAX_CHARS),
        chatId,
        ...(toolCalls.length ? { toolCalls } : {}),
      };
    }

    if (stopReason) {
      const partial = text ? `${text}\n\n` : "";
      return {
        status: "failed",
        mode,
        reasonCode: stopReason,
        summary: `${partial}${buildLoopGuardMessage(stopReason)}`.slice(0, SUMMARY_MAX_CHARS),
        chatId,
        ...(toolCalls.length ? { toolCalls } : {}),
      };
    }

    if (!text) {
      return failed("The model returned an empty response.", mode, { reasonCode: "empty_response", toolCalls });
    }

    return {
      status: "success",
      mode,
      summary: text.slice(0, SUMMARY_MAX_CHARS),
      chatId,
      ...(toolCalls.length ? { toolCalls } : {}),
    };
  } catch (err) {
    // The provider may bill a call that gave no answer: its finished steps, and the one the timeout cut.
    const timedOut = isTimeoutOrAbort(err);
    if (!(await openCall.record?.(timedOut))) await releaseBudget(reservation);
    return failed(
      timedOut ? `The model did not answer within ${WORKFLOW_MODEL_TIMEOUT_MS / 1000} s.` : errorText(err),
      mode,
      { toolCalls },
    );
  }
}
