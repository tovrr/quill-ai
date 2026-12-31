import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/server";
import { deleteProSaleNotice, hasProSaleNotice, saveProSaleNotice } from "@/lib/data/pro-sale-notices";
import { getLocaleMessages } from "@/lib/i18n/server";
import { checkRateLimit } from "@/lib/observability/rate-limit";

export const dynamic = "force-dynamic";

const REQUESTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Runs `task` for the signed-in user. A failure answers 503: the button is an extra. */
async function answer(task: (userId: string) => Promise<NextResponse>) {
  const signedIn = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  if (!signedIn?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return await task(signedIn.user.id);
  } catch (error) {
    console.warn(JSON.stringify({ event: "pro_notice.failed", error: error instanceof Error ? error.name : "unknown" }));
    return NextResponse.json({ error: "Not available" }, { status: 503 });
  }
}

/** Whether this account asked to be told when Pro goes on sale. */
export function GET() {
  return answer(async (userId) => NextResponse.json({ on: await hasProSaleNotice(userId) }));
}

export function POST() {
  return answer(async (userId) => {
    const limit = await checkRateLimit({ key: `pro-notice:${userId}`, max: REQUESTS_PER_DAY, windowMs: DAY_MS });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    await saveProSaleNotice(userId, (await getLocaleMessages()).locale);
    return NextResponse.json({ on: true });
  });
}

export function DELETE() {
  return answer(async (userId) => {
    await deleteProSaleNotice(userId);
    return NextResponse.json({ on: false });
  });
}
