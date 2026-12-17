/** True for the error a body read throws when the client goes away mid-request. */
export function isClientAbort(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "AbortError" || error.message.toLowerCase().includes("aborted");
}

/**
 * Reads a JSON object body. A malformed or non-object body is the client's mistake: the caller
 * answers 400 and nothing is reported as a server error. A client abort is rethrown, so the
 * route's own abort handling (499) still sees it.
 */
export async function readJsonBody<T extends object = Record<string, unknown>>(
  req: Request,
): Promise<{ ok: true; body: T } | { ok: false }> {
  let value: unknown;
  try {
    value = await req.json();
  } catch (error) {
    if (isClientAbort(error)) throw error;
    return { ok: false };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false };
  return { ok: true, body: value as T };
}
