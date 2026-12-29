// What Nirlo receives about a Claude Code action. This runs on the user's computer: only what
// `describeAction` returns is sent. File contents, command output, searches and the arguments of
// MCP tools never leave it.
import os from "node:os";
import path from "node:path";

const MAX_DETAIL = 500;
const DEFAULT_SERVER = "https://nirlo.app";

/** A problem told in our own words. Any other error can quote what it was given, so its text is never shown. */
export class NirloError extends Error {}

/** Why a call failed, safe to show and to keep. */
export const causeOf = (error) => (error instanceof NirloError ? error.message : "unknown error");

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

/**
 * The folder a command runs in, with `~` for the home folder, whose path names the user. `whole`
 * is false when it is cut, or when a hidden character could show another folder.
 */
export function shortFolder(folder, home = os.homedir()) {
  if (!isText(folder)) return { whole: true };
  const inside = isText(home) && (folder === home || folder.startsWith(home.replace(/[\\/]?$/, (end) => end || path.sep)));
  const shown = inside ? `~${folder.slice(home.replace(/[\\/]$/, "").length)}` : folder;
  const short = shown.length > MAX_DETAIL ? `…${shown.slice(1 - MAX_DETAIL).replace(/^[\uDC00-\uDFFF]/, "")}` : shown;
  return { folder: short, whole: short === shown && !/\p{C}/u.test(short) };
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

/** The address of a Nirlo route. The key goes with it, so plain http is for this computer only. */
export function nirloUrl(server, route) {
  let url;
  try {
    url = new URL(route, isText(server) ? server : DEFAULT_SERVER);
  } catch {
    // Refused below, like any address that is not https.
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url?.hostname);
  if (url?.protocol !== "https:" && !(url?.protocol === "http:" && local)) throw new NirloError("The Nirlo address must start with https://");
  return url;
}

/** The action Claude Code gives to a hook, as JSON on stdin. */
export async function readEvent() {
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  return JSON.parse(text);
}

/** The key typed in the plugin's options, without the spaces and line ends of a paste, or null when there is none yet. */
export function nirloKey() {
  const key = process.env.CLAUDE_PLUGIN_OPTION_API_KEY;
  return isText(key) ? key.replace(/\s+/g, "") : null;
}

/** Strict mode, off unless the user turned it on in the plugin's options. */
export function isStrict() {
  return process.env.CLAUDE_PLUGIN_OPTION_STRICT_MODE === "true";
}

/** Calls Nirlo with the key: a GET, or a POST when there is a body. Throws a `NirloError` when it does not answer well. */
export async function callNirlo(route, key, body) {
  if (!/^[\x21-\x7E]+$/.test(key)) throw new NirloError("invalid Nirlo key");
  const url = nirloUrl(process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL, route);
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${key}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new NirloError("fetch failed");
  });
  if (!response.ok) throw new NirloError(`Nirlo answered ${response.status}`);
  return response.json().catch(() => {
    throw new NirloError("unknown answer");
  });
}
