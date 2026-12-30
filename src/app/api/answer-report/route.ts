import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { guestNetwork } from "@/lib/auth/sign-in-limits";
import { REPORT_REASONS, REPORTED_ANSWER_MAX_CHARS, type ReportWait } from "@/lib/chat/answer-report";
import { saveAnswerReport } from "@/lib/data/answer-reports";
import { getClientIp, scheduleErrorReport } from "@/lib/observability/logging";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { readJsonBody } from "@/lib/observability/read-json-body";

export const dynamic = "force-dynamic";

const ROUTE = "/api/answer-report";
const REPORTS_PER_HOUR = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Reports without an account: from one network, then all together. Signed-in users have their own limit only. */
const GUEST_REPORTS_PER_DAY = { network: 5, all: 100 };

const reportSchema = z.object({
  /** What the window told the user about the account ID. */
  signedIn: z.boolean(),
  reason: z.enum(REPORT_REASONS),
  answer: z.string().trim().min(1).max(REPORTED_ANSWER_MAX_CHARS),
});

/** `wait`: the limit that is reached, so the window does not ask to try again now. Null when no count could be read. */
function tooManyReports(retryAfterSeconds: number, wait: ReportWait | null) {
  return NextResponse.json(
    { error: "Too many reports", wait },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

/** The answer to a visitor past a daily limit, or null. The common count comes last: a report refused before does not use it. */
async function refuseGuest(req: Request) {
  const { network, all } = GUEST_REPORTS_PER_DAY;
  const own = await checkRateLimit({ key: `report:guest-day:${guestNetwork(req)}`, max: network, windowMs: DAY_MS });
  if (!own.allowed) return tooManyReports(own.retryAfterSeconds, own.unavailable ? null : "tomorrow");
  const common = await checkRateLimit({ key: "report:guests", max: all, windowMs: DAY_MS });
  if (common.allowed) return null;
  if (!common.unavailable) console.warn(JSON.stringify({ event: "answer_report.guests_limited" }));
  return tooManyReports(common.retryAfterSeconds, common.unavailable ? null : "tomorrow");
}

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
    if (!rateLimit.allowed) return tooManyReports(rateLimit.retryAfterSeconds, rateLimit.unavailable ? null : "later");

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: parsed.status });
    const report = reportSchema.safeParse(parsed.body);
    if (!report.success) return NextResponse.json({ error: "Invalid report" }, { status: 400 });

    // Signed in or out in another tab: the window corrects its text before anything is saved.
    const { signedIn, ...content } = report.data;
    if (signedIn !== (userId !== null)) {
      return NextResponse.json({ error: "Session changed", signedIn: userId !== null }, { status: 409 });
    }

    if (!userId) {
      const refused = await refuseGuest(req);
      if (refused) return refused;
    }

    await saveAnswerReport({ userId, ...content });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    // Only the name: the message of a database error can hold the reported answer.
    const name = error instanceof Error ? error.name : "unknown";
    scheduleErrorReport({ source: "api", route: ROUTE, error: new Error(`Answer report not saved (${name})`) });
    return NextResponse.json({ error: "Report not saved" }, { status: 503 });
  }
}
