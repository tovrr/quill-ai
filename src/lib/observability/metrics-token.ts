import { timingSafeEqual } from "node:crypto";

function safeEquals(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * True when the request carries API_METRICS_TOKEN, in the `x-metrics-token` header or as a
 * Bearer token. Fails closed when the variable is not set. Shared by the /api/admin routes.
 */
export function hasMetricsToken(req: Request): boolean {
  const token = process.env.API_METRICS_TOKEN;
  if (!token) return false;

  const headerToken = req.headers.get("x-metrics-token");
  if (headerToken && safeEquals(headerToken, token)) return true;

  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return safeEquals(authHeader.slice(7).trim(), token);
  }

  return false;
}
