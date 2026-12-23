/**
 * What "Run now" tells the user. No server import: the Autopilot page uses it too.
 */

export const RUN_IN_PROGRESS_MESSAGE = "This workflow is already running. Wait for it to finish.";

export const RUN_NOT_RECORDED_MESSAGE =
  "The workflow ran, but its result could not be saved to the run history. Check your chats before you run it again.";

export const RUNNING_TEXT = "Running now. This can take up to a minute.";

type FinishedRun = { status: "success" | "failed" | "refused"; mode?: "observe" | "active" };

/** The message shown when a run ends. Only a run the server recorded as a success reads as one. */
export function runNowToast(
  name: string,
  run: FinishedRun,
  savedInChat: boolean,
): { message: string; tone: "success" | "error" } {
  switch (run.status) {
    case "success":
      if (run.mode === "observe") return { message: `"${name}" dry run complete`, tone: "success" };
      return { message: `"${name}" run complete${savedInChat ? ". The result is in your chats." : ""}`, tone: "success" };
    case "refused":
      return {
        message: `"${name}" was not run: the tools Autopilot may use changed. Approve it to resume.`,
        tone: "error",
      };
    default:
      return { message: `"${name}" failed. The reason is in the run history.`, tone: "error" };
  }
}
