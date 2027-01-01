import type { ModelMessage } from "ai";
import { parseBuilderArtifact, type PageArtifact } from "@/lib/builder/artifacts";
import { fillsLabels } from "@/lib/builder/fact-labels";

/** Shown in place of a page whose texts to fill in were filled by the model. The open page stays. */
export const PAGE_NOT_CHANGED_TEXT =
  "Your page was not changed: the answer filled in details that you did not give. Give these details, or select Try again.";

const START = "<quill-artifact";

const textOf = (message: ModelMessage) =>
  typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");

/** The page open beside the chat, as the model sees it. Null when it was left out of a long chat. */
export function pageInContext(messages: readonly ModelMessage[]): PageArtifact | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role !== "assistant") continue;
    const text = textOf(messages[index]);
    const artifact = text.includes(START) ? parseBuilderArtifact(text) : null;
    if (artifact) return artifact.type === "page" ? artifact : null;
  }
  return null;
}

/** What the builder does between its passes (losesLabels), for a page that the chat writes in one. */
export function createPageCheck(before: PageArtifact, userText: string, onRefused: () => void) {
  let refused = false;
  return (text: string): string => {
    const start = text.indexOf(START);
    const after = start < 0 ? null : parseBuilderArtifact(text);
    if (after?.type !== "page" || !fillsLabels(before, after, userText)) return text;
    if (!refused) onRefused();
    refused = true;
    return text.slice(0, start) + PAGE_NOT_CHANGED_TEXT;
  };
}

/** Where a tag that opens a creation starts, even when its end is still to come. -1 without one. */
function heldFrom(text: string): number {
  const start = text.indexOf(START);
  if (start >= 0) return start;
  const last = text.lastIndexOf("<");
  return last >= 0 && START.startsWith(text.slice(last)) ? last : -1;
}

type UiChunk = { type: string } & Record<string, unknown>;

/** Holds a page until it is whole, so that `check` can refuse it. Any other text goes through at once. */
export function withPageCheck<T extends UiChunk>(stream: ReadableStream<T>, check: (text: string) => string): ReadableStream<T> {
  let id: unknown;
  let text = "";
  let sent = 0;
  const send = (controller: TransformStreamDefaultController<T>, full: string, end: number) => {
    if (end > sent) controller.enqueue({ type: "text-delta", id, delta: full.slice(sent, end) } as unknown as T);
    sent = Math.max(sent, end);
  };
  const flush = (controller: TransformStreamDefaultController<T>) => {
    const checked = check(text);
    send(controller, checked, checked.length);
    text = "";
    sent = 0;
  };
  return stream.pipeThrough(
    new TransformStream<T, T>({
      transform(chunk, controller) {
        if (chunk.type === "text-delta") {
          id = chunk.id;
          text += String(chunk.delta ?? "");
          const held = heldFrom(text);
          send(controller, text, held < 0 ? text.length : held);
          return;
        }
        // The text ends, or the answer is cut: what was held goes out first.
        if (text && ["text-end", "finish", "error", "abort"].includes(chunk.type)) flush(controller);
        controller.enqueue(chunk);
      },
    }),
  );
}
