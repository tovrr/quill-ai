// Asks Nirlo before an action of Claude Code: is the agent stopped, and does this action need the
// user's approval? Claude Code runs it before each action of the tools listed in hooks/hooks.json.
//
// It never makes Claude Code freer by itself: with nothing to say it prints nothing, and Claude
// Code goes on with its own permission rules. Only a click on Approve in Nirlo allows an action, and
// only when Nirlo showed all of it: otherwise Claude Code still asks as it always does.
import { setTimeout as sleep } from "node:timers/promises";
import { callNirlo, describeAction, nirloKey, readEvent, shortFolder } from "./action.mjs";
import { findRisks } from "./risks.mjs";

/** The server closes a request after 5 minutes. This is a little longer, and shorter than the hook's own limit. */
const MAX_WAIT_MS = 5 * 60_000 + 10_000;

const STOPPED = "This agent is stopped in Nirlo. Its owner can resume it at Approvals.";
const REFUSED = "The user refused this action in Nirlo. Do not try to do it another way: ask them what they want.";
const FORBIDDEN = "The rules set in Nirlo never allow this action. Do not try to do it another way: tell the user.";
const LIMIT = "Nirlo lets its user approve up to 200 actions a day. This limit is reached, so this action was refused. Do not try to do it another way: tell the user.";
const NO_ANSWER = "Nobody approved this action in Nirlo in time, so it was refused. Tell the user, and try again only if they ask.";

function answer(decision, reason, more) {
  const hookSpecificOutput = { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason };
  process.stdout.write(JSON.stringify({ ...more, hookSpecificOutput }));
}

const stop = () => answer("deny", STOPPED, { continue: false, stopReason: STOPPED });

/** Waits for the user's answer. From here on, everything but an approval refuses the action. */
async function waitForAnswer(id, key, seenWhole) {
  const started = Date.now();
  while (Date.now() - started < MAX_WAIT_MS) {
    // Every 2 seconds in the first minute, then every 5.
    await sleep(Date.now() - started < 60_000 ? 2_000 : 5_000);
    const { status } = await callNirlo(`/api/agent/check/${encodeURIComponent(id)}`, key).catch(() => ({ status: "pending" }));
    if (status === "approved") return seenWhole ? answer("allow", "Approved in Nirlo.") : undefined;
    if (status === "stopped") return stop();
    if (status === "denied") return answer("deny", REFUSED);
    if (status === "expired") break;
  }
  answer("deny", NO_ANSWER);
}

async function main() {
  const key = nirloKey();
  if (!key) return;
  const event = await readEvent();
  const action = describeAction(event, process.env.CLAUDE_PROJECT_DIR);
  if (!action) return;
  const { risks, lines, whole } = findRisks(event.tool_name, event.tool_input?.command);
  const place = shortFolder(event.cwd);
  const { decision, id, unchanged } = await callNirlo("/api/agent/check", key, {
    agent: action.agent,
    tool: action.tool,
    sessionId: action.sessionId,
    ...(risks.length > 0 ? { risks, lines, folder: place.folder } : { reportsStop: true }),
  });
  if (decision === "stopped") {
    stop();
    // The check named the tool alone: the log also needs what was refused. The refusal stands without it.
    if (risks.length === 0) await callNirlo("/api/agent/actions", key, { ...action, status: "denied" }).catch(() => {});
  }
  else if (decision === "refused") answer("deny", FORBIDDEN);
  else if (decision === "limit") answer("deny", LIMIT);
  // `unchanged`: Nirlo masked nothing in the lines it shows. The sandbox option is not in them.
  else if (decision === "ask") await waitForAnswer(id, key, whole && place.whole && unchanged === true && !event.tool_input.dangerouslyDisableSandbox);
}

// Exit code 1 is a warning: when Nirlo does not answer, Claude Code goes on with its own rules.
main().catch((error) => {
  console.error(`Nirlo: this action was not checked (${error instanceof Error ? error.message : "unknown error"}).`);
  process.exitCode = 1;
});
