import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { REPORT_REASONS, REPORTED_ANSWER_MAX_CHARS } from "@/lib/chat/answer-report";
import { saveAnswerReport } from "@/lib/data/answer-reports";
import { getClientIp, scheduleErrorReport } from "@/lib/observability/logging";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { readJsonBody } from "@/lib/observability/read-json-body";

export const dynamic = "force-dynamic";

const ROUTE = "/api/answer-report";
const REPORTS_PER_HOUR = 20;

const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  answer: z.string().trim().min(1).max(REPORTED_ANSWER_MAX_CHARS),
});

/** Reports an answer of the AI. Open without an account, like the chat. */
export async function POST(req: Request) {
  try {
    // A failed session check is an error, not a guest: the report would miss the account it is deleted with.
    const session = await auth.api.getSession({ headers: req.headers });
    const userId = session?.user?.id ?? null;

    const rateLimit = await checkRateLimit({
      key: userId ? `report:user:${userId}` : `report:ip:${getClientIp(req)}`,
      max: REPORTS_PER_HOUR,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many reports" },
        { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } },
      );
    }

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: parsed.status });
    const report = reportSchema.safeParse(parsed.body);
    if (!report.success) return NextResponse.json({ error: "Invalid report" }, { status: 400 });

    await saveAnswerReport({ userId, ...report.data });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    // Only the name: the message of a database error can hold the reported answer.
    const name = error instanceof Error ? error.name : "unknown";
    scheduleErrorReport({ source: "api", route: ROUTE, error: new Error(`Answer report not saved (${name})`) });
    return NextResponse.json({ error: "Report not saved" }, { status: 503 });
  }
}
