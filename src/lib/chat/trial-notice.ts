/** The message about the end of the free trial starts this many days before it. */
const DAYS_BEFORE_END = 2;

export type TrialNoticeFacts = { kind: "ending" | "ended"; userId: string; email: string; endsAt?: string };

/** What /api/me/entitlements says about the trial, as the message to show in the chat, or null. */
export function trialNoticeOf(account: {
  userId?: string;
  email?: string;
  trialDaysLeft?: number;
  trialEndsAt?: string;
  trialEnded?: boolean;
}): TrialNoticeFacts | null {
  const { userId, email = "", trialDaysLeft, trialEndsAt } = account;
  if (!userId) return null;
  if (account.trialEnded) return { kind: "ended", userId, email };
  if (trialDaysLeft === undefined || trialDaysLeft > DAYS_BEFORE_END || !trialEndsAt) return null;
  return { kind: "ending", userId, email, endsAt: trialEndsAt };
}
