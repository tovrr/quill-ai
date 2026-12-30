import { NextResponse } from "next/server";
import { maskWholeCommand, recordAction } from "@/lib/agent/action-log";
import { findAgentKey } from "@/lib/agent/api-key";
import { decide, LIMIT_REACHED, REQUESTS_PER_DAY, type AgentDecision } from "@/lib/agent/control";
import { canControlAgents } from "@/lib/agent/control-access";
import { agentCheckSchema, EXTERNAL_ACTIONS_PER_DAY, MAX_CHECK_LENGTH } from "@/lib/agent/external-actions";
import { createAgentRequest, getAgentControl } from "@/lib/data/agent-control";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { agentRequestAlert, scheduleAlert } from "@/lib/push/alerts";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What an agent outside Nirlo may do with its next action: `pass` (its own permission rules
 * apply), `ask` (with the id of the request its owner answers), `refused` (by a rule), `limit` (too
 * many requests today) or `stopped`.
 * Auth: an agent key. An error here lets the agent go on with its own rules, unless its
 * user turned strict mode on: then the plugin refuses the actions with a known risk.
 */
export async function POST(request: Request) {
  const key = await findAgentKey(request);
  if (!key) return NextResponse.json({ error: "Invalid agent key" }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_CHECK_LENGTH) return NextResponse.json({ error: "Check too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = agentCheckSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid check" }, { status: 422 });
  const check = parsed.data;
  // The same filter as the activity log, but never cut: what is approved must be on the screen.
  const lines = check.lines.map(maskWholeCommand);
  const folder = check.folder && maskWholeCommand(check.folder);

  let decision: AgentDecision | "limit" = decide(await getAgentControl(key.id), check.risks);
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
        folder: folder ?? null,
      });
      scheduleAlert(key.userId, agentRequestAlert(id));
      // Whether the owner sees the lines and the folder as the agent sent them. If not, an approval does not replace
      // the agent's own question.
      const unchanged = folder === check.folder && lines.every((line, at) => line === check.lines[at]);
      return NextResponse.json({ decision, id, unchanged });
    }
    decision = "limit";
  }

  if (decision !== "pass" && !(decision === "stopped" && check.reportsStop)) {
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
        error: decision === "limit" ? LIMIT_REACHED : null,
      });
    }
  }
  return NextResponse.json({ decision });
}
