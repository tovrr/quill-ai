import type { ModelMessage } from "ai";
import { parseBuilderArtifact, type PageArtifact } from "@/lib/builder/artifacts";
import { fillsLabels } from "@/lib/builder/fact-labels";

const textOf = (message: ModelMessage) =>
  typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");

/** A longer answer is not read: no page of the builder comes near it, and the text may come from the browser. */
const MAX_READ_LENGTH = 200_000;

const holdsCreation = (text: string) => text.includes("<quill-artifact");
const creationIn = (text: string) => (holdsCreation(text) && text.length <= MAX_READ_LENGTH ? parseBuilderArtifact(text) : null);

/**
 * The page open beside the chat, as the model sees it. Null when it was left out of a long chat, or
 * when the last creation is not a page that can be read: older ones are not tried.
 */
export function pageInContext(messages: readonly ModelMessage[]): PageArtifact | null {
  const last = messages.findLast((message) => message.role === "assistant" && holdsCreation(textOf(message)));
  const artifact = last ? creationIn(textOf(last)) : null;
  return artifact?.type === "page" ? artifact : null;
}

/**
 * Whether an answer changes the page and fills a label with something the user does not seem to have
 * given. The page is kept, and the user is asked to check it: a fact written another way can look the same.
 */
export function answerFillsLabels(before: PageArtifact, answer: string, messages: readonly { role: string; content: string }[]): boolean {
  const after = creationIn(answer);
  if (after?.type !== "page") return false;
  const made = messages.findLastIndex((message) => message.role === "assistant" && holdsCreation(message.content));
  const said = (part: typeof messages) => part.filter((message) => message.role === "user").map((message) => message.content).join("\n");
  return fillsLabels(before, after, said(messages.slice(made + 1)), said(messages.slice(0, made + 1)));
}
