import type { UIMessageChunk } from "ai";

/** The message about the end of the free trial starts this many days before it. */
const DAYS_BEFORE_END = 2;

/** Said when a message of the trial was answered in Fast mode for lack of budget (budget-reservations.ts). */
export const TRIAL_PRO_USED_TEXT = "The Pro usage of your trial is used up for this month. Nirlo continues in Fast mode." as const;

/** Tells the page, with the answer, to show TRIAL_PRO_USED_TEXT. Transient: it is not part of the answer. */
export const TRIAL_PRO_USED_CHUNK = { type: "data-trial-pro-used", data: null, transient: true } as const satisfies UIMessageChunk;

export function withTrialProUsed(stream: ReadableStream<UIMessageChunk>): ReadableStream<UIMessageChunk> {
  let told = false;
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        if (!told) controller.enqueue(TRIAL_PRO_USED_CHUNK);
        told = true;
      },
    }),
  );
}

export type TrialNoticeFacts = { kind: "ending" | "ended" | "used" | "pro-used"; userId: string; email: string; endsAt?: string };

/** What /api/me/entitlements says about the trial, as the message to show in the chat, or null. */
export function trialNoticeOf(account: {
  userId?: string;
  email?: string;
  trialDaysLeft?: number;
  trialEndsAt?: string;
  trialEnded?: boolean;
  trialUsed?: boolean;
}): TrialNoticeFacts | null {
  const { userId, email = "", trialDaysLeft, trialEndsAt } = account;
  if (!userId) return null;
  if (account.trialUsed) return { kind: "used", userId, email };
  if (account.trialEnded) return { kind: "ended", userId, email };
  if (trialDaysLeft === undefined || trialDaysLeft > DAYS_BEFORE_END || !trialEndsAt) return null;
  return { kind: "ending", userId, email, endsAt: trialEndsAt };
}
