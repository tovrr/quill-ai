import type { BetterAuthOptions } from "better-auth";
import { isAPIError } from "better-auth/api";
import { errorForLog, errorTextForLog } from "@/lib/observability/error-reporting";

/** What Better Auth logs, on one redacted line. Of its details, only an error or a text is kept. */
export const authLogger = {
  log(level, message, ...details) {
    const kept = [message, ...details].flatMap((part: unknown) => {
      if (part instanceof Error) return [errorForLog(part)];
      return typeof part === "string" && part ? [errorTextForLog(part)] : [];
    });
    const write = level === "error" ? console.error : level === "warn" ? console.warn : console.info;
    write(`[auth] ${kept.join(": ") || "no detail"}`);
  },
} satisfies BetterAuthOptions["logger"];

/**
 * Called by Better Auth, instead of its own log, for an error that ends a request. Its router prints
 * the same error after that, so the error keeps only its name, its redacted message and its stack.
 */
export function onAuthError(error: unknown): void {
  // An answer such as "wrong password", not a failure.
  if (isAPIError(error)) {
    if (error.status === "INTERNAL_SERVER_ERROR") authLogger.log("error", error.message);
    return;
  }
  authLogger.log("error", errorForLog(error));
  if (!(error instanceof Error)) return;
  const text = errorForLog(error);
  const frames = (error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  for (const key of Object.getOwnPropertyNames(error)) Reflect.deleteProperty(error, key);
  // Not an assignment: the message of a DOMException, such as a timeout, is read-only.
  for (const [key, value] of [["message", text], ["stack", [text, ...frames].join("\n")]]) {
    Reflect.defineProperty(error, key, { value, configurable: true, writable: true });
  }
}
