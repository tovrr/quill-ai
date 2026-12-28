/**
 * Files attached in the chat are kept in `message_file` with their conversation, up to a total per
 * account. Over it the answer is still made from the files, but they are not saved.
 *
 * Used by the server and the browser: no server import here.
 */

/** Bytes of attached files an account can keep. Generated images have their own limit. */
export const SAVED_FILE_LIMITS = { free: 20_000_000, trial: 20_000_000, pro: 100_000_000, team: 100_000_000 } as const;

/** Why files were not saved: the limit of the account, or the one of all accounts together. */
export type UnsavedReason = "account" | "all";

/** Changing a text drops its translation, and its removal from the history, for saved messages. */
export function unsavedFilesText(reason: UnsavedReason, limitBytes: number): string {
  return reason === "account"
    ? `Your files were read for this answer but not saved: you have reached your limit of ${limitBytes / 1_000_000} MB of saved files. Delete a conversation that contains files to make room.`
    : "Your files were read for this answer but could not be saved. Attach them again if you need them later.";
}

const UNSAVED_FILES_TEXT =
  /^Your files were read for this answer but (not saved: you have reached your limit of \d+ MB of saved files\. Delete a conversation that contains files to make room|could not be saved\. Attach them again if you need them later)\.$/;

export function isUnsavedFilesText(text: string): boolean {
  return UNSAVED_FILES_TEXT.test(text.trim());
}

type UiChunk = { type: string; [key: string]: unknown };

/** Adds a note, as a text part of its own, at the end of an answer. `getNote` is asked at that time. */
export function withFilesNote<T extends UiChunk>(stream: ReadableStream<T>, getNote: () => string | null): ReadableStream<T> {
  const id = "unsaved-files-note";
  return stream.pipeThrough(
    new TransformStream<T, T>({
      transform(chunk, controller) {
        const note = chunk.type === "finish" ? getNote() : null;
        if (note) {
          for (const part of [
            { type: "start-step" },
            { type: "text-start", id },
            { type: "text-delta", id, delta: note },
            { type: "text-end", id },
            { type: "finish-step" },
          ]) {
            controller.enqueue(part as unknown as T);
          }
        }
        controller.enqueue(chunk);
      },
    }),
  );
}
