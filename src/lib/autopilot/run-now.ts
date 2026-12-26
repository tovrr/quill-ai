/**
 * What "Run now" tells the user. No server import: the Autopilot page uses it too.
 */

import { inEnglish, type Translate } from "@/lib/i18n/translate";

export const RUN_IN_PROGRESS_MESSAGE = "This workflow is already running. Wait for it to finish.";

/** The counter behind the run slot could not answer: nothing was run (see run-slot.ts). */
export const RUN_UNAVAILABLE_MESSAGE = "Nirlo could not start this workflow right now. Try again in a minute.";

export const RUN_NOT_RECORDED_MESSAGE =
  "The workflow ran, but its result could not be saved to the run history. Check your chats before you run it again.";

export const RUNNING_TEXT = "Running now. This can take up to a minute.";

type FinishedRun = { status: "success" | "failed" | "refused"; mode?: "observe" | "active" };

/** The message shown when a run ends. Only a run the server recorded as a success reads as one. */
export function runNowToast(
  name: string,
  run: FinishedRun,
  savedInChat: boolean,
  t: Translate = inEnglish,
): { message: string; tone: "success" | "error" } {
  switch (run.status) {
    case "success":
      if (run.mode === "observe") return { message: t('"{name}" dry run complete', { name }), tone: "success" };
      return {
        message: savedInChat
          ? t('"{name}" run complete. The result is in your chats.', { name })
          : t('"{name}" run complete', { name }),
        tone: "success",
      };
    case "refused":
      return {
        message: t('"{name}" was not run: the tools Autopilot may use changed. Approve it to resume.', { name }),
        tone: "error",
      };
    default:
      return { message: t('"{name}" failed. The reason is in the run history.', { name }), tone: "error" };
  }
}
