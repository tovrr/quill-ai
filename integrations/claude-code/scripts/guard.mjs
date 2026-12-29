// Asks Nirlo before an action of Claude Code: is the agent stopped, and does this action need the
// user's approval? Claude Code runs it before each action of the tools listed in hooks/hooks.json.
//
// It never makes Claude Code freer by itself: with nothing to say it prints nothing, and Claude
// Code goes on with its own permission rules. Only a click on Approve in Nirlo allows an action, and
// only when Nirlo showed all of it: otherwise Claude Code still asks as it always does.
//
// When Nirlo cannot check the action, Claude Code goes on with its own rules. In strict mode, which
// the user turns on in the plugin's options, an action with a known risk is refused instead.
import { setTimeout as sleep } from "node:timers/promises";
import { callNirlo, causeOf, describeAction, isStrict, NirloError, nirloKey, readEvent, shortFolder } from "./action.mjs";
import { findRisks } from "./risks.mjs";

/** The server closes a request after 5 minutes. This is a little longer, and shorter than the hook's own limit. */
const MAX_WAIT_MS = 5 * 60_000 + 10_000;

const STOPPED = "This agent is stopped in Nirlo. Its owner can resume it at Approvals.";
const REFUSED = "The user refused this action in Nirlo. Do not try to do it another way: ask them what they want.";
const FORBIDDEN = "The rules set in Nirlo never allow this action. Do not try to do it another way: tell the user.";
const LIMIT = "Nirlo lets its user approve up to 200 actions a day. This limit is reached, so this action was refused. Do not try to do it another way: tell the user.";
const NO_ANSWER = "Nobody approved this action in Nirlo in time, so it was refused. Tell the user, and try again only if they ask.";
const notChecked = (why) => `Strict mode is on and Nirlo could not check this action (${why}), so it was refused. Do not try to do it another way: tell the user.`;
/** The decisions of the server that this version knows. */
const DECISIONS = ["pass", "ask", "refused", "limit", "stopped"];

function answer(decision, reason, more) {
  const hookSpecificOutput = { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason };
  process.stdout.write(JSON.stringify({ ...more, hookSpecificOutput }));
}

const stop = () => answer("deny", STOPPED, { continue: false, stopReason: STOPPED });

/** Asks Nirlo what to do with the action. Throws when there is no key, or no answer this version understands. */
async function askNirlo(key, check) {
  if (!key) throw new NirloError("no Nirlo key");
  const reply = await callNirlo("/api/agent/check", key, check);
  if (!DECISIONS.includes(reply?.decision)) throw new NirloError("unknown answer");
  return reply;
}

/** Waits for the user's answer. From here on, everything but an approval refuses the action. */
async function waitForAnswer(id, key, seenWhole) {
  const started = Date.now();
  while (Date.now() - started < MAX_WAIT_MS) {
    // Every 2 seconds in the first minute, then every 5.
    await sleep(Date.now() - started < 60_000 ? 2_000 : 5_000);
    // No answer, or one that says nothing: the action still waits.
    const status = (await callNirlo(`/api/agent/check/${encodeURIComponent(id)}`, key).catch(() => null))?.status;
    if (status === "approved") return seenWhole ? answer("allow", "Approved in Nirlo.") : undefined;
    if (status === "stopped") return stop();
    if (status === "denied") return answer("deny", REFUSED);
    if (status === "expired") break;
  }
  answer("deny", NO_ANSWER);
}

async function main() {
  const key = nirloKey();
  const strict = isStrict();
  if (!key && !strict) return;
  const event = await readEvent();
  const action = describeAction(event, process.env.CLAUDE_PROJECT_DIR);
  if (!action) return;
  const { risks, lines, whole } = findRisks(event.tool_name, event.tool_input?.command);
  const place = shortFolder(event.cwd);
  let reply;
  try {
    reply = await askNirlo(key, {
      agent: action.agent,
      tool: action.tool,
      sessionId: action.sessionId,
      ...(risks.length > 0 ? { risks, lines, folder: place.folder } : { reportsStop: true }),
    });
  } catch (error) {
    if (strict && risks.length > 0) return answer("deny", notChecked(causeOf(error)));
    throw error;
  }
  const { decision, id, unchanged } = reply;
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

// Exit code 1 is a warning: Claude Code goes on with its own rules.
main().catch((error) => {
  console.error(`Nirlo: this action was not checked (${causeOf(error)}).`);
  process.exitCode = 1;
});
