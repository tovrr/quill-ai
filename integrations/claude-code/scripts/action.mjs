// What Nirlo receives about a Claude Code action. This runs on the user's computer: only what
// `describeAction` returns is sent. File contents, command output, searches and the arguments of
// MCP tools never leave it.
import path from "node:path";

const MAX_DETAIL = 500;
const DEFAULT_SERVER = "https://nirlo.app";

const isText = (value) => typeof value === "string" && value.trim() !== "";

/** The first line only: the next ones can hold the content of a file (`cat > a.txt <<EOF`). */
function firstLine(command) {
  const lines = command.trim().split(/\r?\n/);
  return lines.length > 1 ? `${lines[0].slice(0, MAX_DETAIL - 2)} …` : lines[0].slice(0, MAX_DETAIL);
}

/** The path inside the project; outside of it the file name alone, as a full path names the user. */
function shortPath(file, project) {
  const relative = isText(project) ? path.relative(project, file) : "";
  const outside = !relative || relative.startsWith("..") || path.isAbsolute(relative);
  return (outside ? path.basename(file) : relative).slice(0, MAX_DETAIL);
}

/** The address without its credentials, query and fragment. */
function shortUrl(address) {
  try {
    const url = new URL(address);
    return `${url.origin}${url.pathname}`.slice(0, MAX_DETAIL);
  } catch {
    return undefined;
  }
}

/**
 * What Nirlo receives about an action, or null when there is nothing to report. `project` is the
 * folder Claude Code was started in: the current one can be deeper.
 */
export function describeAction(event, project = event?.cwd) {
  if (!event || !isText(event.tool_name)) return null;
  const input = event.tool_input ?? {};
  const file = input.file_path ?? input.notebook_path;
  const action = {
    agent: "claude-code",
    tool: event.tool_name,
    status: event.hook_event_name === "PostToolUseFailure" ? "failed" : "executed",
  };
  if (isText(event.session_id)) action.sessionId = event.session_id;
  if (Number.isFinite(event.duration_ms)) action.durationMs = Math.round(event.duration_ms);
  if (["Bash", "PowerShell"].includes(event.tool_name) && isText(input.command)) action.command = firstLine(input.command);
  if (["Write", "Edit", "NotebookEdit"].includes(event.tool_name) && isText(file)) action.file = shortPath(file, project);
  if (event.tool_name === "WebFetch" && isText(input.url)) action.url = shortUrl(input.url);
  return action;
}

/** The address to send to. The key goes with it, so plain http is for this computer only. */
export function actionsUrl(server) {
  const url = new URL("/api/agent/actions", isText(server) ? server : DEFAULT_SERVER);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("The Nirlo address must start with https://");
  return url;
}
