import type { ModelMessage } from "ai";
import { parseBuilderArtifact, type PageArtifact } from "@/lib/builder/artifacts";
import { fillsLabels } from "@/lib/builder/fact-labels";

const textOf = (message: ModelMessage) =>
  typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");

const creationIn = (text: string) => (text.includes("<quill-artifact") ? parseBuilderArtifact(text) : null);

/** The page open beside the chat, as the model sees it. Null when it was left out of a long chat. */
export function pageInContext(messages: readonly ModelMessage[]): PageArtifact | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const artifact = messages[index].role === "assistant" ? creationIn(textOf(messages[index])) : null;
    if (artifact) return artifact.type === "page" ? artifact : null;
  }
  return null;
}

/**
 * Whether an answer changes the page and fills a label with something the user does not seem to have
 * given. The page is kept, and the user is asked to check it: "a year" written "12 months" looks the same.
 */
export function answerFillsLabels(before: PageArtifact, answer: string, userText: string): boolean {
  const after = creationIn(answer);
  return after?.type === "page" && fillsLabels(before, after, userText);
}
