import type { ModelMessage } from "ai";

/**
 * A model that draws an image by hand as encoded data often never ends it: it writes numbers until
 * its limit, for minutes. No code has that many letters and digits in a row.
 */
const ENDLESS_RUN = 4_000;
const RUN = /^[A-Za-z0-9+/=]+$/;

/** True when the end of `text` is such a run, unless the model is copying it from what it was given. */
export function isEndlessOutput(text: string, given: () => string): boolean {
  if (text.length < ENDLESS_RUN) return false;
  const tail = text.slice(-ENDLESS_RUN);
  return RUN.test(tail) && !given().includes(tail);
}

/** The text the model was given, attached files left out. */
export function textOf(messages: readonly ModelMessage[]): string {
  return messages
    .flatMap(({ content }) =>
      typeof content === "string" ? [content] : content.map((part) => (part.type === "text" ? part.text : "")),
    )
    .join("\n");
}
