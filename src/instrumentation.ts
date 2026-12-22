import type { Instrumentation } from "next";
import { resolveAuthSecret } from "@/lib/auth/secret";

/** Next.js calls this once when a server starts, never during `next build`. A throw stops the start. */
export function register() {
  resolveAuthSecret();
}

/**
 * Next.js calls this for every error it catches on the server (render, route handler, server
 * action, proxy). The report holds no headers and no request body: see
 * `src/lib/observability/error-reporting.ts`.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { reportServerError } = await import("@/lib/observability/error-reporting");
  await reportServerError({
    source: "request",
    // The route pattern (/chat/[id]), not the real path: ids would make every hit a new error.
    route: context.routePath || request.path,
    method: request.method,
    routeType: context.routeType,
    error,
  });
};
