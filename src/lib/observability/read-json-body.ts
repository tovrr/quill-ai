/**
 * True for the error a body read throws when the client goes away mid-request. A JSON
 * SyntaxError is never an abort, even when the body it quotes contains the word "aborted".
 */
export function isClientAbort(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof SyntaxError) return false;
  if (error.name === "AbortError") return true;
  const code = (error as Error & { code?: unknown }).code;
  if (code === "ABORT_ERR" || code === "ECONNRESET") return true;
  return error.message.toLowerCase().includes("aborted");
}

export type JsonBodyFailure = {
  ok: false;
  /** 400 for a malformed or non-object body, 499 when the client went away. */
  status: 400 | 499;
  error: "invalid_json" | "client_aborted";
  message: string;
};

/**
 * Reads a JSON object body. Both failures are the client's, never a server error: the caller
 * answers `status` with `message` and logs `error`, and nothing is reported.
 */
export async function readJsonBody<T extends object = Record<string, unknown>>(
  req: Request,
): Promise<{ ok: true; body: T } | JsonBodyFailure> {
  let value: unknown;
  try {
    value = await req.json();
  } catch (error) {
    if (isClientAbort(error)) {
      return { ok: false, status: 499, error: "client_aborted", message: "Client closed request" };
    }
    return { ok: false, status: 400, error: "invalid_json", message: "Invalid JSON" };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, status: 400, error: "invalid_json", message: "Invalid JSON" };
  }
  return { ok: true, body: value as T };
}
