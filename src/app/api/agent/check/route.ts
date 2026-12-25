import { NextResponse } from "next/server";
import { maskArgs, recordAction } from "@/lib/agent/action-log";
import { findAgentKey } from "@/lib/agent/api-key";
import { decide, REQUESTS_PER_DAY } from "@/lib/agent/control";
import { canControlAgents } from "@/lib/agent/control-access";
import { agentCheckSchema, EXTERNAL_ACTIONS_PER_DAY, MAX_REPORT_LENGTH } from "@/lib/agent/external-actions";
import { createAgentRequest, getAgentControl } from "@/lib/data/agent-control";
import { checkRateLimit } from "@/lib/observability/rate-limit";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What an agent outside Nirlo may do with its next action: `pass` (its own permission rules
 * apply), `ask` (with the id of the request its owner answers), `refused` or `stopped`.
 * Auth: an agent key. An error here lets the agent go on with its own rules.
 */
export async function POST(request: Request) {
  const key = await findAgentKey(request);
  if (!key) return NextResponse.json({ error: "Invalid agent key" }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_REPORT_LENGTH) return NextResponse.json({ error: "Check too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = agentCheckSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid check" }, { status: 422 });
  const check = parsed.data;
  // The same filter as the activity log.
  const lines = check.lines.map((command) => String((maskArgs({ command }) as { command: unknown }).command));

  let decision = decide(await getAgentControl(key.id), check.risks);
  // The rules are part of Pro: on Free, the agent never waits for Nirlo and keeps its own permission
  // rules. A stop made while on Pro holds until its owner resumes the agent, which Free allows.
  if (decision === "ask" || decision === "refused") {
    try {
      if (!(await canControlAgents(key.userId))) return NextResponse.json({ decision: "pass" });
    } catch {
      return NextResponse.json({ error: "Approvals are not available" }, { status: 503 });
    }
  }
  if (decision === "ask") {
    const limit = await checkRateLimit({ key: `agent-requests:${key.userId}`, max: REQUESTS_PER_DAY, windowMs: DAY_MS });
    if (limit.allowed) {
      const id = await createAgentRequest({
        keyId: key.id,
        userId: key.userId,
        sessionId: check.sessionId ?? null,
        tool: check.tool,
        risks: check.risks,
        lines,
      });
      return NextResponse.json({ decision, id });
    }
    decision = "refused";
  }

  if (decision !== "pass") {
    // The same daily limit as the finished actions: a refused agent that insists cannot fill the log.
    const limit = await checkRateLimit({ key: `agent-actions:${key.userId}`, max: EXTERNAL_ACTIONS_PER_DAY, windowMs: DAY_MS });
    if (limit.allowed) {
      await recordAction({
        userId: key.userId,
        source: check.agent,
        requestId: check.sessionId ?? null,
        action: check.tool,
        risk: check.risks.join(", ") || null,
        status: "denied",
        argsMasked: lines.length > 0 ? { lines } : null,
      });
    }
  }
  return NextResponse.json({ decision });
}
