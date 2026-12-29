import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { reportServerError } from "@/lib/observability/error-reporting";
import { getClientIp } from "@/lib/observability/logging";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { readJsonBody } from "@/lib/observability/read-json-body";

const ROUTE = "/api/confirm-email";
const MAX_TOKEN_CHARS = 2_000;
/** Tries per network address: a class of thirty people shares one. */
const TRIES = { max: 60, windowMs: 15 * 60 * 1000 };

/** Confirms an email address with the token of its link, sent in the body. Answers as Better Auth does: `code` and `message`. */
export async function POST(req: Request) {
  const { allowed, retryAfterSeconds } = await checkRateLimit({ key: `confirm-email-ip:${getClientIp(req)}`, ...TRIES });
  if (!allowed) {
    return answer({ message: "Too many requests. Please try again later." }, 429, { "Retry-After": String(retryAfterSeconds) });
  }

  const read = await readJsonBody<{ token?: unknown }>(req);
  if (!read.ok) return answer({ message: read.message }, read.status);
  const { token } = read.body;
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_CHARS) return answer({ code: "INVALID_TOKEN" }, 401);

  try {
    const response = await auth.api.verifyEmail({ query: { token }, headers: req.headers, asResponse: true });
    if (response.ok) return answer({ ok: true }, 200);
    const { code, message } = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
    return answer({ code, message }, response.status);
  } catch (error) {
    await reportServerError({ source: "api", route: ROUTE, error });
    return answer({}, 500);
  }
}

function answer(body: object, status: number, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
