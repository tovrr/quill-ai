import { AUTO_RUN_REFUSED_TEXT } from "@/lib/builder/auto-run";
import { ATTACHMENT_TEXT } from "@/lib/chat/attachment-types";
import { TRIAL_PRO_USED_TEXT } from "@/lib/chat/trial-notice";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import { translate, type Message, type Messages } from "@/lib/i18n/translate";

/**
 * Texts that reach the screen as data: errors of the server, and notices kept in a conversation.
 * They stay in English where they are made, saved and compared (the model must not see a
 * translated notice), and are translated here, when shown. Only these: an answer of the model that
 * happens to be a word of the interface must not change.
 */
const SYSTEM_TEXTS: readonly Message[] = [
  ATTACHMENT_TEXT.unsupported,
  ATTACHMENT_TEXT.unreadable,
  ATTACHMENT_TEXT.notSaved,
  ATTACHMENT_TEXT.tooLarge,
  ATTACHMENT_TEXT.tooManyFiles,
  ATTACHMENT_TEXT.imageTooLarge,
  ATTACHMENT_TEXT.imagesTooLarge,
  ATTACHMENT_TEXT.tooLong,
  ATTACHMENT_TEXT.textOnlyModel,
  "This answer is incomplete: it reached the maximum length. Select Continue to get the rest, or Try again to start over.",
  "This answer is incomplete: the AI provider's safety filter stopped it. Rephrase your request, or select Try again.",
  "This answer is incomplete: a technical problem interrupted it. Select Try again.",
  "This answer is incomplete: it reached the maximum number of steps. Select Continue to go on, or Try again to start over.",
  "Nothing was built: the result was too long to finish. Ask for a smaller version, or select Try again.",
  "Nothing was built: the AI provider's safety filter stopped it. Rephrase your request, or select Try again.",
  "Nothing was built: a technical problem interrupted it. Select Try again.",
  "Working on it…",
  "Something went wrong on our end.",
  "An error occurred.",
  "This tool approval was already answered, so nothing ran again. Ask again to get a new approval request.",
  "This tool approval is not valid for this chat, so nothing ran. Ask again to get a new approval request.",
  "Tool approvals are not available on this server.",
  "I stopped here because the assistant kept returning empty answers and more steps would not have helped. You can rephrase the request or try again.",
  "I stopped here because the assistant kept repeating the same step and more steps would not have helped. You can rephrase the request or try again.",
  "I stopped here because its tools kept failing and more steps would not have helped. You can rephrase the request or try again.",
  "Authentication required.",
  "Authentication required",
  "Another live preview is still starting. Please retry in a moment.",
  "Daily live preview limit reached ({n}/day).",
  "Too many files (max {n})",
  "Too many files (max {n}).",
  "Files are too large (max 4 MB in total).",
  "File \"{name}\" exceeds the 200 KB limit",
  "Total artifact size exceeds the 2 MB limit",
  "Failed to generate ZIP archive",
  "{file}: \"{path}\" is missing.",
  "Missing package.json.",
  "Missing App Router core files (app/layout.tsx + app/page.tsx, or src/app equivalents).",
  "Missing tsconfig.json.",
  "Missing next.config file.",
  "Missing app/globals.css (or src/app/globals.css).",
  "package.json is not valid JSON.",
  "package.json missing Next.js dependency (next).",
  "package.json missing react dependency.",
  "package.json missing react-dom dependency.",
  "Bundle looks like {found} but artifact type is {type}.",
  "Export failed with status {n}",
  "I could not render that response. Please retry.",
  "I could not complete that response. Please retry, or switch to a different mode.",
  "The answer did not reach your browser. Please retry, or reload the page.",
  "Request interrupted before completion. Please retry.",
  "I hit an error while responding: {error}",
  "The assistant ran into an error before completing the response.",
  "Could not verify your account status. Check your connection and try again.",
  "Could not verify your account status. Paid features may be shown conservatively until retry.",
  "Failed to load this conversation. Check your connection and try again.",
  "Failed to load this conversation. Refresh and try again.",
  "This conversation was not found. It may have been deleted.",
  "We could not import your guest conversation after sign-in. Your local copy is still intact.",
  "Could not update chat title. Please try again.",
  "Daily limit reached for this mode ({n} messages/day).",
  "Daily guest limit reached ({n} messages/day). Sign in to keep chatting.",
  "Daily web search limit reached ({n}/day).",
  "Monthly usage limit reached. Upgrade to Pro for a higher limit, or wait until the 1st of next month (UTC).",
  TRIAL_PRO_USED_TEXT,
  "Monthly usage limit reached. It resets on the 1st of next month (UTC).",
  "Nirlo has reached its daily limit for all accounts. It starts again at midnight (UTC).",
  "Nirlo has reached its daily limit for guests and free accounts. It starts again at midnight (UTC).",
  "Daily token limit reached ({used} / {limit}). Upgrade to Pro for higher limits.",
  "Daily token limit reached ({used} / {limit}). Try again tomorrow.",
  "Monthly token limit reached ({used} / {limit}).",
  "Sign in to use Think and Pro modes.",
  "Sign in to use web search.",
  "Web search is not configured yet.",
  "Think and Pro are paid modes. Upgrade your account to use them.",
  "Think and Pro are paid modes.",
  "Think and Pro are part of the Pro plan, which is not on sale yet.",
  "Too many requests. Please retry shortly.",
  "Too many exports in a row. Please try again in a minute.",
  LIMIT_UNAVAILABLE_MESSAGE,
  "You do not have access to this chat.",
  "Image generation failed. Please try again.",
  "This image could not be saved. Download it now: it will be gone when you reload the page.",
  "This image was shown once but could not be saved.",
  "This image is too large to be saved or shown. Please try again with a simpler description.",
  "You have reached your limit of {n} saved images. Delete a conversation that contains images to make room.",
  "Your files were read for this answer but not saved: you have reached your limit of {n} MB of saved files. Delete a conversation that contains files to make room.",
  "Check your page: texts to fill in were replaced. Make sure that the new texts are right.",
  "Your files were read for this answer but could not be saved. Attach them again if you need them later.",
  "Daily image limit reached",
  "Monthly usage limit reached",
  "Daily limit reached",
  "Too many image requests. Please retry shortly.",
  "Sign in to preview React apps.",
  "You used your free previews. Sign in to continue previewing apps.",
  "You used your free guest previews. Sign in to keep using live preview.",
  "Too many preview requests. Please retry shortly.",
  "Preview generation failed",
  "Preview unavailable.",
  "Preview unavailable right now.",
  "Preview sandbox failed.",
  "Live preview is busy right now. Your project is unchanged. Please try again in a few minutes.",
  "Live preview is not available right now. Your project is unchanged. Please try again later.",
  AUTO_RUN_REFUSED_TEXT,
  "Preview sandbox request failed.",
  "Live preview sandboxes are not enabled on this server.",
  "Something went wrong. Please try again.",
  "Copy failed. Select the link and copy it.",
  "Failed to load GitHub connection",
  "Failed to publish",
  "Publish failed ({status})",
  "Repo not selected. Select it in Settings first.",
  "Failed to load repos ({status})",
  "Failed to save selection",
  "Failed to remove selection",
  "Failed to pull repo ({status})",
  "Unauthorized",
  "Document not found",
  "File not found",
  "Internal server error",
  "GitHub not connected",
  "No text files found in this repo (or all files were too large/binary).",
  "This run is incomplete: the answer reached the maximum length. Shorten the workflow's instruction.",
  "This run is incomplete: the answer reached the maximum length. Shorten the workflow's instruction. To get the rest now, reply \"continue\" in this run's chat.",
  "This run is incomplete: the AI provider's safety filter stopped it. Rephrase the workflow's instruction.",
  "This run is incomplete: a technical problem interrupted it. The next scheduled run will try again.",
  "This run is incomplete: it reached the maximum number of steps. Simplify the workflow's instruction.",
  "Refused: the tools Autopilot may use changed after you approved this workflow. Nothing was run. Review it and approve the new policy to resume.",
  "Token budget exhausted: {reason}",
  "Usage limit reached: {reason}",
  "The model returned an empty response.",
  "The model did not answer within {n} s.",
  "This workflow is already running. Wait for it to finish.",
  "Nirlo could not start this workflow right now. Try again in a minute.",
  "You can have up to {n} active workflows. Pause or delete one to start another.",
  "The workflow ran, but its result could not be saved to the run history. Check your chats before you run it again.",
  "Could not update \"{name}\". Please try again.",
  "Network error. Please try again.",
  "Failed to create workflow",
  "Workflow not found",
  "Workflow is paused",
  "Invalid payload",
  "Google sign-in did not finish. Please try again.",
  "GitHub sign-in did not finish. Please try again.",
  "An account already uses this email address. Sign in the way you did before, with your password or with Google, then link GitHub in Settings.",
  "GitHub gave us no confirmed email address. Confirm your address on GitHub, then try again.",
  "Registration failed. Please try again.",
  "Sign in failed. Please check your credentials and try again.",
  "Something went wrong. Check your connection and try again.",
  "Invalid email or password",
  "Invalid email",
  "User already exists. Use another email.",
  "Password too short",
  "Password too long",
  "Too many requests. Please try again later.",
  "We cannot send more confirmation emails today. Try again tomorrow.",
  "The two passwords are different.",
];

const EXACT: ReadonlySet<string> = new Set(SYSTEM_TEXTS);

const PATTERNS = SYSTEM_TEXTS.filter((text) => text.includes("{")).map((text) => {
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  const source = text
    .split(/\{\w+\}/)
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("(.+)");
  return { text, names, regex: new RegExp(`^${source}$`) };
});

/** Longer than any system text with its values: a longer text is one of the model or of a user. */
const MAX_SYSTEM_TEXT = 2000;

/**
 * The text in the language of `messages`; `null` is English. A text not known here (a network error,
 * a code of GitHub) gives the `fallback`, or is returned as it is without one.
 */
export function systemText(messages: Messages | null, text: string, fallback?: Message): string {
  if (!messages && !fallback) return text;
  const known = text.trim();
  if (EXACT.has(known)) return translate(messages, known);
  for (const { text: pattern, names, regex } of known.length > MAX_SYSTEM_TEXT ? [] : PATTERNS) {
    const match = regex.exec(known);
    // A value can be a text of its own: "I hit an error while responding: …".
    if (match) {
      const values = Object.fromEntries(names.map((name, i) => [name, systemText(messages, match[i + 1])]));
      return translate(messages, pattern, values);
    }
  }
  return fallback ? translate(messages, fallback) : text;
}

/** How the notices start that are saved after the text of an answer (`loop-guards.ts`, `incomplete-answer.ts`). */
const NOTICE_START = /^(I stopped here because|This answer is incomplete:|Nothing was built:|This run is incomplete:|Your files were read for this answer but) /;

/** A saved answer that was cut can end with notices in the same text, one paragraph each. */
export function splitNotices(text: string): [answer: string, notices: string[]] {
  const notices: string[] = [];
  let end = text.lastIndexOf("\n\n");
  while (end >= 0 && NOTICE_START.test(text.slice(end + 2))) {
    notices.unshift(text.slice(end + 2));
    text = text.slice(0, end);
    end = text.lastIndexOf("\n\n");
  }
  return [text, notices];
}

/** An answer of the model, shown: only the notices at its end are translated. */
export function answerText(messages: Messages | null, text: string): string {
  if (!messages) return text;
  const [answer, notices] = splitNotices(text);
  return [answer, ...notices].map((part) => systemText(messages, part)).join("\n\n");
}

/** The saved result of an Autopilot run, shown. The notice of a cut run comes first, before its text. */
export function runText(messages: Messages | null, text: string): string {
  const end = text.indexOf("\n\n");
  const first = text.slice(0, end);
  if (end < 0 || !NOTICE_START.test(first)) return answerText(messages, text);
  return `${systemText(messages, first)}${text.slice(end)}`;
}

/**
 * The marks left by `shared-message.ts` where a file or an image was, translated inside the text.
 * `imageNotSharedText` cuts a caption at 300 characters.
 */
export function sharedMediaText(messages: Messages | null, text: string): string {
  if (!messages) return text;
  return text
    .replaceAll("[File not shared]", () => translate(messages, "[File not shared]"))
    .replaceAll("[Image not shared]", () => translate(messages, "[Image not shared]"))
    .replace(/\[Image not shared: (.{0,300}?)\](?!\])/g, (_, caption: string) =>
      translate(messages, "[Image not shared: {caption}]", { caption }),
    );
}
