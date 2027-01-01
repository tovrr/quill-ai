import type { Message } from "@/lib/i18n/translate";

export const FEEDBACK_KINDS = ["bug", "opinion", "idea"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, Message> = {
  bug: "Report a bug",
  opinion: "Give feedback",
  idea: "Ask for a feature",
};

/** What helps us act on each kind of message, shown in the empty field. */
export const FEEDBACK_HINTS: Record<FeedbackKind, Message> = {
  bug: "What did you do, and what happened instead?",
  opinion: "What do you like, and what bothers you?",
  idea: "What would you like to do with Nirlo?",
};

export const FEEDBACK_MAX_CHARS = 4_000;

/** The first part of an address, such as "/missions": an address can hold the id of a chat or a creation. */
export function feedbackPage(pathname: string): string {
  return /^\/[a-z0-9-]{0,40}/.exec(pathname)?.[0] ?? "/";
}

export type FeedbackResult = "sent" | "failed" | "limited";

export async function sendFeedback(kind: FeedbackKind, message: string, pathname: string): Promise<FeedbackResult> {
  try {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, message, page: feedbackPage(pathname) }),
    });
    if (response.ok) return "sent";
    if (response.status !== 429) return "failed";
    const refusal = (await response.json()) as { limited?: unknown };
    return refusal.limited === true ? "limited" : "failed";
  } catch {
    return "failed";
  }
}
