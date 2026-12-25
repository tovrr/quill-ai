// Sends a finished Claude Code action to Nirlo. Claude Code runs it after each action of the tools
// listed in hooks/hooks.json.
import { callNirlo, describeAction, nirloKey, readEvent } from "./action.mjs";

async function main() {
  const key = nirloKey();
  if (!key) return;
  const action = describeAction(await readEvent(), process.env.CLAUDE_PROJECT_DIR);
  if (action) await callNirlo("/api/agent/actions", key, action);
}

// Exit code 1 is a warning for Claude Code, never a refusal: the action is already done, and a
// Nirlo that does not answer must not stop the work.
main().catch((error) => {
  console.error(`Nirlo: this action was not logged (${error instanceof Error ? error.message : "unknown error"}).`);
  process.exitCode = 1;
});
