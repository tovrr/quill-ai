/** What an address asks a new chat for: a message to send, a handoff to read, a text to write in the message box. */
const PARAMS = ["q", "hf", "draft"] as const;

/** Removes it from the address once a message is sent: a page loaded again does not ask for it a second time. */
export function clearOpeningRequest(url: URL): boolean {
  const asked = PARAMS.filter((param) => url.searchParams.has(param));
  for (const param of asked) url.searchParams.delete(param);
  return asked.length > 0;
}
