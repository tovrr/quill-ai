import { db } from "@/db";
import { modelUsageEvents } from "@/db/schema";
import { desc, sql } from "drizzle-orm";
import { estimateImageCostUsd, estimateTextCostUsd } from "@/lib/observability/model-prices";
import { reportBudgetAlertIfCrossed } from "@/lib/chat/cost-budgets";
import { releaseBudget, type BudgetReservation } from "@/lib/chat/budget-reservations";
import { errorForLog } from "@/lib/observability/error-reporting";
import type { UserTier } from "@/lib/chat/token-budgets";

type ChatMode = "fast" | "thinking" | "advanced";
/** "canvas-intent": the check of canvas-intent.ts, which is not an answer. */
type UsageFeature = "chat" | "image" | "canvas-intent";

type LanguageUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  [key: string]: unknown;
};

type ModelUsageInput = {
  userId?: string;
  chatId?: string;
  route: string;
  feature: UsageFeature;
  mode?: ChatMode;
  provider: string;
  model: string;
  usage?: LanguageUsage;
  imageCount?: number;
  providerMetadata?: unknown;
  /** The caller's budget tier: when given, crossing 80 % of the monthly budget is reported once. */
  budgetTier?: UserTier;
  /** The budget reserved for this call: released once the real cost is saved. */
  reservation?: BudgetReservation | null;
};

export async function recordModelUsage(input: ModelUsageInput) {
  // Every call gets a cost: a model without a known price is charged at the highest one.
  const estimatedCostUsd =
    input.feature === "image"
      ? estimateImageCostUsd({ provider: input.provider, model: input.model, imageCount: input.imageCount ?? 1 })
      : estimateTextCostUsd({
          provider: input.provider,
          model: input.model,
          inputTokens: input.usage?.inputTokens,
          outputTokens: input.usage?.outputTokens,
        });

  try {
    await db.insert(modelUsageEvents).values({
      userId: input.userId,
      // Null when the chat was deleted while the answer was running: its cost still counts.
      chatId: input.chatId ? sql`(SELECT "id" FROM "chat" WHERE "id" = ${input.chatId})` : undefined,
      route: input.route,
      feature: input.feature,
      mode: input.mode,
      provider: input.provider,
      model: input.model,
      inputTokens: input.usage?.inputTokens,
      outputTokens: input.usage?.outputTokens,
      totalTokens: input.usage?.totalTokens,
      reasoningTokens: input.usage?.reasoningTokens,
      cachedInputTokens: input.usage?.cachedInputTokens,
      imageCount: input.imageCount ?? 0,
      estimatedCostUsd,
      rawUsage: input.usage,
      providerMetadata: input.providerMetadata,
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "model_usage.record.failed",
        route: input.route,
        provider: input.provider,
        model: input.model,
        error: errorForLog(error),
      })
    );
    // The reservation is kept: it stands for the cost that could not be saved, until it ends.
    return;
  }

  await releaseBudget(input.reservation);

  if (input.userId && input.budgetTier) {
    await reportBudgetAlertIfCrossed(input.userId, input.budgetTier, estimatedCostUsd);
  }
}

export async function getRecentModelUsageEvents(limit = 200) {
  try {
    return await db.query.modelUsageEvents.findMany({
      orderBy: [desc(modelUsageEvents.createdAt)],
      limit,
    });
  } catch (error) {
    throw new Error(
      error instanceof Error ? `model_usage_unavailable:${error.message}` : "model_usage_unavailable"
    );
  }
}
