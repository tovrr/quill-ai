/** The saved title of a chat without a name, in every language. */
export const UNNAMED_CHAT_TITLE = "New chat";

/**
 * The title to save after an edit, or null when it did not change. The field shows an unnamed chat
 * in the page's language (`shownUnnamed`): that text, like an empty field, is not a name.
 */
export function chatTitleToSave(input: { draft: string; current: string; shownUnnamed: string }): string | null {
  const typed = input.draft.replace(/\s+/g, " ").trim();
  const title = typed && typed !== input.shownUnnamed ? typed : UNNAMED_CHAT_TITLE;
  return title === input.current ? null : title;
}
