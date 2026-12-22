/**
 * The message box after a click on a suggestion of the home screen: the suggestion, then what the
 * user had typed. `previous` is the suggestion put there before, which the new one replaces.
 */
export function fillDraft(current: string, previous: string | null, suggestion: string): string {
  const typed = (previous && current.startsWith(previous) ? current.slice(previous.length) : current).trim();
  return typed ? `${suggestion.trimEnd()} ${typed}` : suggestion;
}
