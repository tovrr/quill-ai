import { parseBuilderArtifact } from "@/lib/builder/artifacts";

/**
 * Where a creation starts in an answer: its tag, or its JSON without the tag. Read from what the
 * model writes, never guessed from the question. A tag named in a sentence is not a creation.
 */
const CREATION_START = /<quill-artifact>\s*(?:```\w*\s*)?(?:\{|<quill-file\s)|\{\s*"artifactVersion"\s*:/i;
/** The tag, or its first letters, alone on its line at the end of what has arrived so far. */
const CUT_TAG = /(?:^|\n)\s*(?:```\w*\s*)?<quill[\w-]*>?\s*(?:```\w*\s*)?$/i;

/** While an answer is being written: it holds a creation that is not whole yet, whose code is not to be shown. */
export function isCreationUnfinished(text: string): boolean {
  if (CUT_TAG.test(text)) return true;
  const start = text.search(CREATION_START);
  if (start < 0) return false;
  // A project in tags can be read after each of its files: only the closing tag says that it is whole.
  if (/<quill-artifact>/i.test(text)) return !/<\/quill-artifact>/i.test(text.slice(start));
  return parseBuilderArtifact(text) === null;
}

/** The answer to start by itself in Live Preview: nothing when it was cut, or its creation was. */
export function creationToStart(text: string, isWholeAnswer: boolean): string | null {
  return isWholeAnswer && !isCreationUnfinished(text) ? text : null;
}

/** A page written without the envelope: half of it would be drawn again at each piece. */
export function isPageUnfinished(text: string): boolean {
  return /<!doctype html|<html[\s>]/i.test(text) && !/<\/html>/i.test(text);
}

/** The title of a creation that is still being written, once it has arrived. */
export function unfinishedTitle(text: string): string | null {
  const start = text.search(CREATION_START);
  if (start < 0) return null;
  // Before the content of the creation: the code may have a "title" of its own.
  const header = text.slice(start).split(/"(?:payload|files|html|markdown)"\s*:|<quill-file\s/i, 1)[0];
  const raw = /"title"\s*:\s*("(?:[^"\\\n]|\\.){1,300}")/.exec(header)?.[1];
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as string).trim() || null;
  } catch {
    return null;
  }
}

/**
 * A page written without a code block, and the words after it. Its closing tag ends a line: a script
 * of the page, or the words after it, can name that tag inside a line.
 */
export function splitPage(text: string): [page: string, after: string] {
  const close = /<\/html>(?=[ \t]*(?:\r?\n|$))/i.exec(text);
  const start = close?.index ?? text.toLowerCase().lastIndexOf("</html>");
  if (start < 0) return [text, ""];
  const end = start + "</html>".length;
  return [text.slice(0, end), text.slice(end).trim()];
}

/** An answer with the code of a page, in a code block or not. */
export function holdsPageCode(text: string): boolean {
  return /(?:^|\n)\s*(?:<!doctype html|<html[\s>])/i.test(text);
}

/** A whole HTML page, or the start of one: the Canvas shows it, so the chat keeps its code in a box. */
export function isPageCode(code: string): boolean {
  return /^\s*(?:<!doctype html|<html[\s>])/i.test(code);
}
