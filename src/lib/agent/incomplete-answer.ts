/**
 * Why a model answer ended before it was complete, and what the user reads about it.
 *
 * Every provider says why it stopped (the AI SDK's `finishReason`). Only `stop` means the
 * answer is whole: a length limit, a safety filter or an error leaves a cut text that looks
 * like a finished one. The chat, the page builder, the CLI and Autopilot all ask
 * `incompleteReason` before they show, save or parse an answer.
 *
 * The notice is saved as the last text part of the message, so a reloaded chat still shows it
 * and the browser finds it with `findIncompleteReason` to offer Continue / Try again. Changing
 * a CHAT or BUILDER text therefore drops the buttons on messages saved with the old one.
 *
 * Pure: used by the server and the browser.
 */

import { isUnsavedFilesText } from "@/lib/chat/saved-files";

export type IncompleteReason = "length" | "content-filter" | "error" | "step-limit";

export type FinishInfo = {
  /** The AI SDK's unified finish reason of the last step; undefined when the call failed. */
  finishReason: string | undefined;
  /** Model steps made, and the most allowed. Only for a call that has tools. */
  steps?: number;
  maxSteps?: number;
  /** The last step waits for the user to approve a tool call: paused, not cut. */
  awaitingApproval?: boolean;
};

/** Null when the answer is complete. An unknown reason counts as an error, never as complete. */
export function incompleteReason(info: FinishInfo): IncompleteReason | null {
  switch (info.finishReason) {
    case "stop":
      return null;
    case "length":
      return "length";
    case "content-filter":
      return "content-filter";
    case "tool-calls":
      if (info.maxSteps === undefined) return "error";
      return !info.awaitingApproval && (info.steps ?? 0) >= info.maxSteps ? "step-limit" : null;
    default:
      // error, other, interrupted, or no reason at all.
      return "error";
  }
}

export const CHAT_INCOMPLETE_TEXT: Readonly<Record<IncompleteReason, string>> = {
  length:
    "This answer is incomplete: it reached the maximum length. Select Continue to get the rest, or Try again to start over.",
  "content-filter":
    "This answer is incomplete: the AI provider's safety filter stopped it. Rephrase your request, or select Try again.",
  error: "This answer is incomplete: a technical problem interrupted it. Select Try again.",
  "step-limit":
    "This answer is incomplete: it reached the maximum number of steps. Select Continue to go on, or Try again to start over.",
};

/** The page builder drops a cut draft: half a page or app is of no use. It makes no tool step. */
export const BUILDER_INCOMPLETE_TEXT: Readonly<Record<Exclude<IncompleteReason, "step-limit">, string>> = {
  length: "Nothing was built: the result was too long to finish. Ask for a smaller version, or select Try again.",
  "content-filter":
    "Nothing was built: the AI provider's safety filter stopped it. Rephrase your request, or select Try again.",
  error: "Nothing was built: a technical problem interrupted it. Select Try again.",
};

export const CLI_INCOMPLETE_TEXT: Readonly<Record<Exclude<IncompleteReason, "step-limit">, string>> = {
  length: "Incomplete answer: it reached the maximum length. Ask for a shorter answer, or for one part at a time.",
  "content-filter":
    "Incomplete answer: the AI provider's safety filter stopped it. Rephrase your request and ask again.",
  error: "Incomplete answer: a technical problem interrupted it. Ask again.",
};

const AUTOPILOT_INCOMPLETE_TEXT: Readonly<Record<IncompleteReason, string>> = {
  length: "This run is incomplete: the answer reached the maximum length. Shorten the workflow's instruction.",
  "content-filter":
    "This run is incomplete: the AI provider's safety filter stopped it. Rephrase the workflow's instruction.",
  error: "This run is incomplete: a technical problem interrupted it. The next scheduled run will try again.",
  "step-limit":
    "This run is incomplete: it reached the maximum number of steps. Simplify the workflow's instruction.",
};

/** `savedInChat`: the partial answer is in a chat, where the user can ask for the rest. */
export function autopilotIncompleteText(reason: IncompleteReason, savedInChat: boolean): string {
  const text = AUTOPILOT_INCOMPLETE_TEXT[reason];
  return savedInChat && reason === "length" ? `${text} To get the rest now, reply "continue" in this run's chat.` : text;
}

/** What Continue sends, as the user's next message. */
export const CONTINUE_PROMPT = "Continue exactly where you stopped.";

type TextPart = { type: "text"; text: string };

/** The saved form of an answer: its text, then the notice as a part of its own. */
export function withNoticePart(text: string, notice: string | null): { content: string; parts: TextPart[] } {
  const texts = [text, notice ?? ""].filter((part) => part.trim());
  return { content: texts.join("\n\n"), parts: texts.map((part) => ({ type: "text", text: part })) };
}

/** Shown under a page changed in the chat when labels were filled with something the user may not have given. */
export const PAGE_TO_CHECK_TEXT = "Check your page: texts to fill in were replaced. Make sure that the new texts are right.";

const REASON_BY_NOTICE: ReadonlyMap<string, IncompleteReason> = new Map(
  [CHAT_INCOMPLETE_TEXT, BUILDER_INCOMPLETE_TEXT].flatMap((texts) =>
    (Object.entries(texts) as Array<[IncompleteReason, string]>).map(([reason, text]) => [text, reason] as const),
  ),
);

/** The reason behind a notice text, or null for any other text. */
export function reasonOfNotice(text: unknown): IncompleteReason | null {
  return typeof text === "string" ? (REASON_BY_NOTICE.get(text.trim()) ?? null) : null;
}

/** Continue makes sense only where there is a partial answer to go on from. */
export function canContinueAfter(text: string): boolean {
  const notice = text.trim();
  return notice === CHAT_INCOMPLETE_TEXT.length || notice === CHAT_INCOMPLETE_TEXT["step-limit"];
}

/** Every notice a saved message can hold, Autopilot's included (those get no buttons). */
const ALL_NOTICES: ReadonlySet<string> = new Set([
  ...REASON_BY_NOTICE.keys(),
  PAGE_TO_CHECK_TEXT,
  ...(Object.keys(AUTOPILOT_INCOMPLETE_TEXT) as IncompleteReason[]).flatMap((reason) => [
    autopilotIncompleteText(reason, true),
    autopilotIncompleteText(reason, false),
  ]),
]);

const isNotice = (text: string) => ALL_NOTICES.has(text) || isUnsavedFilesText(text);

type HistoryMessage = { role?: unknown; content?: unknown; parts?: unknown };

/**
 * The history as the model must see it: its own answers without the notices, which are for the
 * user. Otherwise "Continue" would go on from the notice, not from where the answer was cut.
 * An answer that was only a notice is left out. User messages are never changed.
 */
export function withoutNotices<M extends HistoryMessage>(messages: readonly M[]): M[] {
  return messages.flatMap((message) => {
    if (message.role !== "assistant") return [message];
    const next = { ...message };
    let changed = false;

    if (typeof message.content === "string") {
      let content = message.content.trimEnd();
      // One paragraph each, at the end.
      for (let last = content.split("\n\n").at(-1) ?? ""; isNotice(last); last = content.split("\n\n").at(-1) ?? "") {
        content = content.slice(0, -last.length).trimEnd();
        next.content = content;
        changed = true;
      }
    }
    if (Array.isArray(message.parts)) {
      const parts = (message.parts as Array<{ type?: unknown; text?: unknown } | null>).filter(
        (part) => !(part?.type === "text" && typeof part.text === "string" && isNotice(part.text.trim())),
      );
      if (parts.length < message.parts.length) {
        next.parts = parts;
        changed = true;
      }
    }
    if (!changed) return [message];

    const hasParts = Array.isArray(next.parts) && next.parts.some((part) => part?.type !== "step-start");
    return hasParts || next.content ? [next] : [];
  });
}

type MessageWithParts = { id: string; role: string; parts?: ReadonlyArray<{ type: string }> };

/** Why the message is incomplete, from the notice it carries; null when it carries none. */
export function findIncompleteReason(message: MessageWithParts): IncompleteReason | null {
  for (const part of message.parts ?? []) {
    const reason = part.type === "text" ? reasonOfNotice((part as { text?: unknown }).text) : null;
    if (reason) return reason;
  }
  return null;
}

/**
 * For the browser, when the connection drops: the server could not send its notice, so the
 * partial answer gets one here. Unchanged when the message is gone or already has a notice.
 */
export function markInterrupted<M extends MessageWithParts>(messages: M[], messageId: string): M[] {
  return messages.map((message) =>
    message.id === messageId && message.role === "assistant" && !findIncompleteReason(message)
      ? { ...message, parts: [...(message.parts ?? []), { type: "text", text: CHAT_INCOMPLETE_TEXT.error }] }
      : message,
  );
}

/** One log line per cut answer: codes only, never the text. */
export function logIncompleteAnswer(input: {
  source: "chat" | "builder" | "cli" | "autopilot";
  reason: IncompleteReason;
  provider: string;
  model: string;
  /** Builder pass or Autopilot attempt. */
  step?: string;
}): void {
  console.warn(JSON.stringify({ event: "model.answer_incomplete", ...input }));
}

type UiChunk = { type: string; [key: string]: unknown };

/**
 * Passes a UI message stream through and adds one notice, as a text part of its own, before
 * the `finish` chunk or before the `error` chunk (the browser stops reading at an error). An
 * `abort` chunk, for a call cut by its time limit, becomes an unfinished answer: the browser takes
 * an abort for the user's own Stop and would show the cut text as a whole one.
 * `getNotice` receives what the stream showed; null adds nothing.
 */
export function appendIncompleteNotice<T extends UiChunk>(
  stream: ReadableStream<T>,
  getNotice: (info: FinishInfo & { errorText?: string }) => string | null,
): ReadableStream<T> {
  const id = "incomplete-answer-notice";
  let steps = 0;
  let awaitingApproval = false;
  let done = false;

  return stream.pipeThrough(
    new TransformStream<T, T>({
      transform(chunk, controller) {
        if (chunk.type === "start-step") {
          steps += 1;
          awaitingApproval = false;
        } else if (chunk.type === "tool-approval-request") {
          awaitingApproval = true;
        }

        const isAbort = chunk.type === "abort";
        if (!done && (isAbort || chunk.type === "finish" || chunk.type === "error")) {
          done = true;
          const isError = chunk.type === "error";
          const notice = getNotice({
            finishReason: isError ? "error" : (chunk.finishReason as string | undefined),
            steps,
            awaitingApproval,
            ...(isError ? { errorText: String(chunk.errorText ?? "") } : {}),
          });
          if (notice) {
            // Before `finish` the last step is closed; before `error` or `abort` it is still open.
            const text = [
              { type: "text-start", id },
              { type: "text-delta", id, delta: notice },
              { type: "text-end", id },
            ];
            const extra = isError || isAbort ? text : [{ type: "start-step" }, ...text, { type: "finish-step" }];
            for (const part of extra) controller.enqueue(part as unknown as T);
          }
        }
        controller.enqueue(isAbort ? ({ type: "finish", finishReason: "error" } as unknown as T) : chunk);
      },
    }),
  );
}
