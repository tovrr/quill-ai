import { NextResponse } from "next/server";
import { recordAction } from "@/lib/agent/action-log";
import { userIdFromAgentKey } from "@/lib/agent/api-key";
import {
  EXTERNAL_ACTIONS_PER_DAY,
  externalActionRow,
  externalActionSchema,
  MAX_REPORT_LENGTH,
} from "@/lib/agent/external-actions";
import { checkRateLimit } from "@/lib/observability/rate-limit";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One action of an agent that runs outside Nirlo, finished or refused by a stop, added to the user's activity log.
 * Auth: an agent key (/api/user/api-key). Sent by report.mjs and guard.mjs, in integrations/claude-code/scripts.
 */
export async function POST(request: Request) {
  const userId = await userIdFromAgentKey(request);
  if (!userId) return NextResponse.json({ error: "Invalid agent key" }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_REPORT_LENGTH) return NextResponse.json({ error: "Report too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const action = externalActionSchema.safeParse(body);
  if (!action.success) return NextResponse.json({ error: "Invalid action" }, { status: 422 });

  // Per user, not per key: a new key does not give a new allowance.
  const limit = await checkRateLimit({
    key: `agent-actions:${userId}`,
    max: EXTERNAL_ACTIONS_PER_DAY,
    windowMs: DAY_MS,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Daily action limit reached" },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } },
    );
  }

  const id = await recordAction(externalActionRow(userId, action.data));
  if (!id) return NextResponse.json({ error: "The action could not be saved" }, { status: 503 });
  return NextResponse.json({ ok: true }, { status: 201 });
}
