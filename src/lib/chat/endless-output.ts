import type { ModelMessage } from "ai";

/**
 * A model that draws an image by hand as encoded data often never ends it: it writes numbers until
 * its limit, for minutes. No code has that many letters and digits in a row.
 */
const ENDLESS_RUN = 4_000;
const BREAK = /[^A-Za-z0-9+/=]/;

/** Where the run at the end of `text` starts. */
function runStart(text: string): number {
  let start = text.length;
  while (start > 0 && !BREAK.test(text[start - 1])) start -= 1;
  return start;
}

/**
 * Reads one answer piece by piece, and says when its end is such a run. A model that copies an
 * image it was given may go on: the rest of that answer is no longer checked.
 */
export function endlessOutputCheck(given: () => string): (piece: string) => boolean {
  let run = "";
  let isCopy = false;
  return (piece) => {
    if (isCopy) return false;
    const start = runStart(piece);
    run = start > 0 ? piece.slice(start) : run + piece;
    if (run.length < ENDLESS_RUN) return false;
    isCopy = given().includes(run.slice(0, ENDLESS_RUN));
    return !isCopy;
  };
}

/** The text the model was given, attached files left out. */
export function textOf(messages: readonly ModelMessage[]): string {
  return messages
    .flatMap(({ content }) =>
      typeof content === "string" ? [content] : content.map((part) => (part.type === "text" ? part.text : "")),
    )
    .join("\n");
}
