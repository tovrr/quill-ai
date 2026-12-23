// Shared by the server hook (deletion.ts) and the button: no server import here.

import type { Message } from "@/lib/i18n/translate";

export const ACCOUNT_DELETION_CODES = {
  subscriptionActive: "SUBSCRIPTION_ACTIVE",
  subscriptionUnlinked: "SUBSCRIPTION_UNLINKED",
  checkFailed: "SUBSCRIPTION_CHECK_FAILED",
} as const;

/** What the user types to confirm. */
export const DELETE_CONFIRMATION = "DELETE";

export type DeletionProblem = { text: Message; action?: "billing" | "sign-in" };

/** The text shown for an error of /api/auth/delete-user. */
export function deletionProblem(code: string | undefined): DeletionProblem {
  switch (code) {
    case ACCOUNT_DELETION_CODES.subscriptionActive:
      return {
        text: "Your subscription still renews. Cancel it first, then delete your account.",
        action: "billing",
      };
    case ACCOUNT_DELETION_CODES.subscriptionUnlinked:
      return {
        text: "A subscription for your email address is not linked to this account. If you just paid, try again in a few minutes. Otherwise, write to support@nirlo.app.",
      };
    case ACCOUNT_DELETION_CODES.checkFailed:
      return { text: "We could not check your subscription. Nothing was deleted. Please try again." };
    // Better Auth: the session is more than a day old.
    case "SESSION_EXPIRED":
    case "SESSION_NOT_FRESH":
      return { text: "For your security, sign in again, then delete your account.", action: "sign-in" };
    default:
      return { text: "We could not delete your account. Please try again or write to support@nirlo.app." };
  }
}
