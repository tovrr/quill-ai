// Sends a finished Claude Code action to Nirlo. Claude Code runs it after each action of the tools
// listed in hooks/hooks.json, and gives it the action as JSON on stdin.
import { actionsUrl, describeAction } from "./action.mjs";

const isText = (value) => typeof value === "string" && value.trim() !== "";

async function main() {
  const key = process.env.CLAUDE_PLUGIN_OPTION_API_KEY;
  if (!isText(key)) return;
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  const action = describeAction(JSON.parse(text), process.env.CLAUDE_PROJECT_DIR);
  if (!action) return;
  const response = await fetch(actionsUrl(process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL), {
    method: "POST",
    headers: { authorization: `Bearer ${key.trim()}`, "content-type": "application/json" },
    body: JSON.stringify(action),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Nirlo answered ${response.status}`);
}

// Exit code 1 is a warning for Claude Code, never a refusal: the action is already done, and a
// Nirlo that does not answer must not stop the work.
main().catch((error) => {
  console.error(`Nirlo: this action was not logged (${error instanceof Error ? error.message : "unknown error"}).`);
  process.exitCode = 1;
});
