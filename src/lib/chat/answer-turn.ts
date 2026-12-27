import type { UIMessage } from "ai";
import { findIncompleteReason } from "@/lib/agent/incomplete-answer";
import { hasRenderableAssistantContent } from "@/lib/ai/assistant-message-utils";

/** What the page knows about the answer to the last question it sent. */
export type AnswerTurn = {
  /** When the question was sent, or the server last said it was working; null once its answer is no longer waited for. */
  waitingSince: number | null;
  /** The answer was stopped on purpose, until the next question. */
  stopped: boolean;
};

export const NO_TURN: AnswerTurn = { waitingSince: null, stopped: false };

/** A new question forgets the Stop of the one before, so that its own errors are shown. */
export function questionSent(now: number): AnswerTurn {
  return { waitingSince: now, stopped: false };
}

/** The server said that it is still working on the answer: the wait starts again from now. */
export function answerStillComing(turn: AnswerTurn, now: number): AnswerTurn {
  return turn.waitingSince === null ? turn : { ...turn, waitingSince: now };
}

/** How long the page still waits before it gives up (ms): 0 when it must now, null when it waits for nothing. */
export function waitLeft(turn: AnswerTurn, now: number, limitMs: number): number | null {
  return turn.waitingSince === null ? null : Math.max(0, turn.waitingSince + limitMs - now);
}

export function answerStopped(): AnswerTurn {
  return { waitingSince: null, stopped: true };
}

export function answerEnded(turn: AnswerTurn): AnswerTurn {
  return { ...turn, waitingSince: null };
}

/** Stopping an answer can end its request with an error, which is not one for the user. */
export function isErrorShown(turn: AnswerTurn): boolean {
  return !turn.stopped;
}

/**
 * True for an answer that was really received to its end: not stopped, failed, cut on the way, or
 * ended by a limit of the model. The server can end a cut answer with "stop": its notice tells.
 */
export function isWholeAnswer(
  end: { isAbort: boolean; isError: boolean; isDisconnect: boolean; finishReason?: string },
  message: UIMessage,
): boolean {
  if (end.isAbort || end.isError || end.isDisconnect || end.finishReason !== "stop") return false;
  return hasRenderableAssistantContent(message) && !findIncompleteReason(message);
}

/**
 * What to do with the conversation once nothing is being received. An answer stopped before its
 * first word is not an error: its empty bubble is removed.
 */
export function endOfAnswer(
  turn: AnswerTurn,
  last: { role: string; hasContent: boolean } | undefined,
): "keep" | "remove-empty-answer" | "say-not-received" | "say-not-completed" {
  if (last?.role !== "assistant") return turn.waitingSince !== null ? "say-not-received" : "keep";
  if (last.hasContent) return "keep";
  return turn.stopped ? "remove-empty-answer" : "say-not-completed";
}
