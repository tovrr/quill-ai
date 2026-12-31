import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { feedbackEmail } from "@/lib/email/feedback-email";
import { sendEmail } from "@/lib/email/send";
import { FEEDBACK_KINDS, FEEDBACK_MAX_CHARS } from "@/lib/feedback";
import { scheduleErrorReport } from "@/lib/observability/logging";
import { checkRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";
import { readJsonBody } from "@/lib/observability/read-json-body";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;
/** For one account, then for all: these emails share the daily quota of the account emails (EMAILS_PER_DAY). */
const MESSAGES_PER_DAY = { account: 3, all: 10 };

const feedbackSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string().trim().min(1).max(FEEDBACK_MAX_CHARS),
  page: z.string().regex(/^\/[a-z0-9-]{0,40}$/),
});

/** Sends a bug, an opinion or an idea to our mailbox. Accounts only: the shared email quota is small. */
export async function POST(req: Request) {
  const taken: string[] = [];
  try {
    const user = (await auth.api.getSession({ headers: req.headers }))?.user;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await readJsonBody(req);
    if (!body.ok) return NextResponse.json({ error: body.message }, { status: body.status });
    const feedback = feedbackSchema.safeParse(body.body);
    if (!feedback.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });

    // The common count comes last: a message refused before does not use it.
    for (const { key, max } of [
      { key: `feedback:user:${user.id}`, max: MESSAGES_PER_DAY.account },
      { key: "feedback:all", max: MESSAGES_PER_DAY.all },
    ]) {
      const limit = await checkRateLimit({ key, max, windowMs: DAY_MS });
      if (!limit.allowed) {
        await Promise.all(taken.map((each) => releaseRateLimit(each)));
        return NextResponse.json(
          { error: "Too many messages", limited: !limit.unavailable },
          { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
        );
      }
      taken.push(key);
    }

    await sendEmail(
      feedbackEmail({
        ...feedback.data,
        browser: (req.headers.get("user-agent") ?? "").slice(0, 300),
        account: { id: user.id, email: user.email, emailVerified: user.emailVerified },
      }),
    );
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    await Promise.all(taken.map((key) => releaseRateLimit(key))).catch(() => {});
    // Only the name: no part of the message goes in a log.
    const name = error instanceof Error ? error.name : "unknown";
    scheduleErrorReport({ source: "api", route: "/api/feedback", error: new Error(`Feedback not sent (${name})`) });
    return NextResponse.json({ error: "Message not sent" }, { status: 503 });
  }
}
