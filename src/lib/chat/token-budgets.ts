import { db } from '@/db';
import { modelUsageEvents } from '@/db/schema';
import { and, eq, gte, sql } from 'drizzle-orm';
import type { ChatMode } from '@/lib/chat/model-selection';
import { describeErrorForLog } from '@/lib/autopilot/errors';
import { startOfUtcDay, startOfUtcMonth } from '@/lib/chat/cost-budgets';

/**
 * Token Budgets - Prevent abuse and control costs
 * 
 * Free tier: 1M tokens/day, 10M tokens/month
 * Pro tier: 5M tokens/day, 60M tokens/month
 *
 * A safety net against abuse: the everyday limits are the daily message counts
 * (model-selection.ts) and the monthly dollar budget (cost-budgets.ts). Days and months are UTC.
 */

export const TOKEN_BUDGETS = {
  free: { daily: 1_000_000, monthly: 10_000_000 },
  pro: { daily: 5_000_000, monthly: 60_000_000 },
};

const tokensUsedSql = sql<number>`COALESCE(SUM(COALESCE(${modelUsageEvents.inputTokens}, 0) + COALESCE(${modelUsageEvents.outputTokens}, 0)), 0)`;

/** Tokens a user has spent since `since` (input + output, every route). */
export async function getTokensUsedSince(userId: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ total: tokensUsedSql })
    .from(modelUsageEvents)
    .where(and(eq(modelUsageEvents.userId, userId), gte(modelUsageEvents.createdAt, since)));
  return Number(row?.total ?? 0);
}

/**
 * Budget tier. Every paid plan (Pro, Team, an active trial, PAID_USER_EMAILS) is 'pro': the chat
 * gets it from evaluateChatAccess (access-gates.ts) and Autopilot from resolveTier (run-workflow.ts).
 */
export type UserTier = 'free' | 'pro';

/**
 * Context budgets - the most input, in estimated tokens, sent to the model in one chat
 * request. Over it, the oldest turns are summarised (src/lib/chat/context-compaction.ts).
 */
export const CONTEXT_TOKEN_BUDGETS: Record<UserTier, Record<ChatMode, number>> = {
  free: { fast: 12_000, thinking: 24_000, advanced: 32_000 },
  pro: { fast: 32_000, thinking: 64_000, advanced: 96_000 },
};

export function getContextTokenBudget(tier: UserTier, mode: ChatMode): number {
  const budgets = CONTEXT_TOKEN_BUDGETS[tier] ?? CONTEXT_TOKEN_BUDGETS.free;
  return budgets[mode] ?? budgets.advanced;
}

/**
 * Check if user has remaining token budget for this request
 */
export async function checkTokenBudget(
  userId: string,
  tier: UserTier,
  estimatedTokens: number
): Promise<{ allowed: boolean; reason?: string; dailyUsed?: number; monthlyUsed?: number; unverified?: true }> {
  const budget = TOKEN_BUDGETS[tier] ?? TOKEN_BUDGETS.free;
  const now = new Date();

  try {
    const dailyUsed = await getTokensUsedSince(userId, startOfUtcDay(now));
    if (dailyUsed + estimatedTokens > budget.daily) {
      return {
        allowed: false,
        reason: `Daily token limit reached (${dailyUsed.toLocaleString()} / ${budget.daily.toLocaleString()}). ${tier === 'free' ? 'Upgrade to Pro for higher limits.' : 'Try again tomorrow.'}`,
        dailyUsed,
        monthlyUsed: 0,
      };
    }
    
    const monthlyUsed = await getTokensUsedSince(userId, startOfUtcMonth(now));
    
    if (monthlyUsed + estimatedTokens > budget.monthly) {
      return {
        allowed: false,
        reason: `Monthly token limit reached (${monthlyUsed.toLocaleString()} / ${budget.monthly.toLocaleString()}).`,
        dailyUsed,
        monthlyUsed,
      };
    }
    
    return {
      allowed: true,
      dailyUsed,
      monthlyUsed,
    };
  } catch (error) {
    // Fail open - if DB is unavailable, allow the request but log warning.
    // The error class and code only: a query error message carries the SQL parameters.
    console.error(JSON.stringify({ event: 'token_budget.read_failed', ...describeErrorForLog(error) }));
    return {
      allowed: true,
      dailyUsed: 0,
      monthlyUsed: 0,
      unverified: true,
    };
  }
}

/**
 * Get user's current token usage statistics
 */
export async function getTokenUsageStats(userId: string, tier: UserTier): Promise<{
  daily: { used: number; limit: number; remaining: number };
  monthly: { used: number; limit: number; remaining: number };
  tier: UserTier;
}> {
  const now = new Date();
  const budget = TOKEN_BUDGETS[tier] ?? TOKEN_BUDGETS.free;
  const dailyUsed = await getTokensUsedSince(userId, startOfUtcDay(now));
  const monthlyUsed = await getTokensUsedSince(userId, startOfUtcMonth(now));
  
  return {
    daily: {
      used: dailyUsed,
      limit: budget.daily,
      remaining: Math.max(0, budget.daily - dailyUsed),
    },
    monthly: {
      used: monthlyUsed,
      limit: budget.monthly,
      remaining: Math.max(0, budget.monthly - monthlyUsed),
    },
    tier,
  };
}
