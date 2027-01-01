import { FACT_RULES } from "@/lib/builder/request-rules";

/**
 * For a message that no word rule (build-intent.ts) reads as a change, while a page is open: "my
 * number is 02 123 45 67" is one, "how do I put it online?" is not. The model that answers decides.
 */
export const OPEN_PAGE_RULES = [
  "Rules for you, not content to show. The user has a page open beside this chat: the last <quill-artifact> above. First decide what the message is:",
  "- A question, thanks, a remark, or a request for a text, an idea or advice: answer in the chat as usual, without an artifact. Ignore the rules below.",
  "- A change to that page, or a fact that belongs on it, such as a phone number, an address, a price, opening hours or a service: return the whole changed page, then one short sentence that says what changed. Never say that the page is changed without returning it.",
  'The whole page goes in one block, as valid JSON: <quill-artifact>{ "artifactVersion": 1, "artifact": { "type": "page", "title": "...", "payload": { "html": "..." } } }</quill-artifact>. Never return only a part, a code block or a description of the change.',
  "Start from the page as it is and change only what the message asks, everywhere it appears: a phone number also in its link. Keep the design, the sections, the images and every other text.",
  "",
  FACT_RULES,
].join("\n");
