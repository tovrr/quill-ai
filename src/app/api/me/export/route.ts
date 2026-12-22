import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { exportConversations } from "@/lib/account/export";
import { auth } from "@/lib/auth/server";
import { checkRateLimit } from "@/lib/observability/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const EXPORTS_PER_HOUR = 5;

/** Settings > Privacy > Download your data: the user's own conversations, as one JSON file. */
export async function GET() {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id, name, email, createdAt } = sessionData.user;

  const rateLimit = await checkRateLimit({ key: `export:user:${id}`, max: EXPORTS_PER_HOUR, windowMs: 60 * 60 * 1000 });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many downloads" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } },
    );
  }

  // Streamed: a long history is larger than a function may return in one piece. A failure on the
  // way breaks the download instead of ending a file that looks complete.
  const chunks = exportConversations({ id, name, email, createdAt });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="nirlo-data-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
