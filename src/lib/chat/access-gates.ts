import { countUserMessagesToday } from "@/lib/data/db-helpers";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { isWebSearchConfigured } from "@/lib/integrations/web-search";
import { getDailyLimitForMode, type ChatMode } from "@/lib/chat/model-selection";
import { consumeGuestMessageQuota } from "@/lib/chat/guest-quota";
import { consumeWebSearchQuota } from "@/lib/chat/web-search-quota";

export type ChatAccessFailure = {
  status: number;
  errorCode: string;
  message: string;
};

export type ChatAccessEvaluationResult = {
  hasPaidAccess: boolean;
  userTier: "free" | "pro";
  failure?: ChatAccessFailure;
};

type EvaluateChatAccessInput = {
  userId: string;
  userEmail: string;
  /** The address a guest is counted under. */
  clientIp: string;
  shouldPersist: boolean;
  selectedMode: ChatMode;
  effectiveWebSearchRequested: boolean;
};

export async function evaluateChatAccess(input: EvaluateChatAccessInput): Promise<ChatAccessEvaluationResult> {
  const { userId, userEmail, clientIp, shouldPersist, selectedMode, effectiveWebSearchRequested } = input;

  const entitlement = shouldPersist ? await resolveUserEntitlements({ userId, email: userEmail }) : null;
  const hasPaidAccess = shouldPersist && Boolean(entitlement?.canUsePaidModes);

  // Determine user tier early for all checks
  const userTier: "free" | "pro" = hasPaidAccess ? "pro" : "free";

  // Guest users are limited to free mode; auth is required for think/pro tiers.
  if (!shouldPersist && selectedMode !== "fast") {
    return {
      hasPaidAccess,
      userTier,
      failure: {
        status: 401,
        errorCode: "auth_required_mode",
        message: "Sign in to use Think and Pro modes.",
      },
    };
  }

  if (effectiveWebSearchRequested && !shouldPersist) {
    return {
      hasPaidAccess,
      userTier,
      failure: {
        status: 401,
        errorCode: "auth_required_web_search",
        message: "Sign in to use web search.",
      },
    };
  }

  if (effectiveWebSearchRequested && !isWebSearchConfigured()) {
    return {
      hasPaidAccess,
      userTier,
      failure: {
        status: 503,
        errorCode: "web_search_not_configured",
        message: "Web search is not configured yet.",
      },
    };
  }

  if (effectiveWebSearchRequested && shouldPersist) {
    const searchQuota = await consumeWebSearchQuota({ userId, hasPaidAccess });
    const dailySearchLimit = searchQuota.limit;

    if (!searchQuota.allowed) {
      return {
        hasPaidAccess,
        userTier,
        failure: {
          status: 429,
          errorCode: "web_search_daily_quota_reached",
          message: `Daily web search limit reached (${dailySearchLimit}/day).`,
        },
      };
    }
  }

  // Paid mode enforcement for authenticated users.
  if (shouldPersist && selectedMode !== "fast" && !hasPaidAccess) {
    return {
      hasPaidAccess,
      userTier,
      failure: {
        status: 402,
        errorCode: "paid_mode_required",
        message: "Think and Pro are paid modes. Upgrade your account to use them.",
      },
    };
  }

  if (shouldPersist) {
    const usedToday = await countUserMessagesToday(userId);
    const dailyLimit = getDailyLimitForMode(selectedMode);
    if (usedToday >= dailyLimit) {
      return {
        hasPaidAccess,
        userTier,
        failure: {
          status: 429,
          errorCode: "daily_quota_reached",
          message: `Daily limit reached for this mode (${dailyLimit} messages/day).`,
        },
      };
    }
  }

  // Last, so that a message refused for another reason is not counted.
  if (!shouldPersist) {
    const guestQuota = await consumeGuestMessageQuota(clientIp);
    if (!guestQuota.allowed) {
      return {
        hasPaidAccess,
        userTier,
        failure: {
          status: 429,
          errorCode: "guest_daily_quota_reached",
          message: `Daily guest limit reached (${guestQuota.limit} messages/day). Sign in to keep chatting.`,
        },
      };
    }
  }

  return { hasPaidAccess, userTier };
}
