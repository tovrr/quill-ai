// Finds, on the user's computer, the commands that need care: sending code, deleting files and
// putting something online. The whole command is read here; Nirlo only receives the lines found.
// It is a help for people of good faith, not a barrier: a script can hide a command.

const MAX_LINES = 10;
const MAX_LINE = 240;

/** Run before the real command: `sudo rm`, `npx vercel`. */
const PREFIXES = new Set(["sudo", "env", "command", "time", "nohup", "timeout", "nice", "exec", "xargs", "npx", "bunx", "pnpx", "then", "do", "else", "if", "while", "!"]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const DELETES = new Set(["rm", "rmdir", "unlink", "shred", "del", "erase", "rd", "ri", "remove-item"]);

/** Tools that put something online, with the words that do it. */
const DEPLOYS = {
  netlify: ["deploy"],
  ntl: ["deploy"],
  wrangler: ["deploy", "publish"],
  firebase: ["deploy"],
  fly: ["deploy"],
  flyctl: ["deploy"],
  railway: ["up", "deploy"],
  serverless: ["deploy"],
  sls: ["deploy"],
  gcloud: ["deploy"],
  docker: ["push"],
  kubectl: ["apply", "delete", "rollout"],
  helm: ["install", "upgrade"],
  terraform: ["apply", "destroy"],
  tofu: ["apply", "destroy"],
  cargo: ["publish"],
  gem: ["push"],
  twine: ["upload"],
};
/** `vercel` alone deploys, so its other commands are listed instead. */
const VERCEL_SAFE = new Set(["env", "logs", "log", "inspect", "ls", "list", "login", "logout", "whoami", "link", "pull", "dev", "build", "help", "teams", "switch", "projects", "project", "init", "git"]);

const isFlag = (word) => word.startsWith("-");

function risksOfWords(all) {
  const words = [...all];
  while (words.length > 0 && (PREFIXES.has(words[0].toLowerCase()) || /^([A-Za-z_]\w*=|\d+[smhd]?$)/.test(words[0]) || isFlag(words[0]))) words.shift();
  if (words.length === 0) return [];
  const name = words[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd)$/, "");
  const rest = words.slice(1);
  const plain = rest.filter((word) => !isFlag(word));

  if (DELETES.has(name)) return ["delete"];
  if (name === "find") {
    const run = rest.findIndex((word) => /^-(exec|execdir|ok)$/.test(word));
    return rest.includes("-delete") || (run >= 0 && risksOfWords(rest.slice(run + 1)).includes("delete")) ? ["delete"] : [];
  }
  if (name === "git") {
    // `git -C folder -c name=value push`: these options take the next word.
    let at = 0;
    while (at < rest.length && isFlag(rest[at])) at += /^(-C|-c|--git-dir|--work-tree)$/.test(rest[at]) ? 2 : 1;
    if (rest[at] === "push") return ["push"];
    return ["clean", "rm"].includes(rest[at]) ? ["delete"] : [];
  }
  if (name === "gh") {
    return /^(pr merge|release create|workflow run)$/.test(plain.slice(0, 2).join(" ")) ? ["deploy"] : [];
  }
  if (PACKAGE_MANAGERS.has(name)) {
    if (["dlx", "exec", "x"].includes(plain[0])) return risksOfWords(rest.slice(rest.indexOf(plain[0]) + 1));
    const script = plain[0] === "run" ? plain[1] : plain[0];
    return script === "publish" || /^deploy\b/.test(script ?? "") ? ["deploy"] : [];
  }
  if (name === "vercel" || name === "vc") {
    const asksOnly = rest.some((word) => ["--version", "-v", "--help", "-h"].includes(word));
    return asksOnly || VERCEL_SAFE.has(plain[0]) ? [] : ["deploy"];
  }
  return Object.hasOwn(DEPLOYS, name) && plain.some((word) => DEPLOYS[name].includes(word)) ? ["deploy"] : [];
}

const SHELL = /(?:^|[\s;&|(/\\])(?:bash|sh|zsh|dash|ksh|pwsh|powershell)(?:\.exe)?/.source;
const RUNS_NEXT_TEXT = new RegExp(`${SHELL}\\s(?:[^"'\\n]*\\s)?-\\w*c(?:ommand)?\\s*$|\\beval\\s*$|\\bssh\\s[^"'\\n]*$`, "i");
const RUNS_HEREDOC = new RegExp(`${SHELL}\\b|\\bssh\\s`, "i");

const blank = (text, filler = " ") => text.replace(/[^\n]/g, filler);

/**
 * The command with the same length and lines, but without what is only text: the content of files
 * written with `<<EOF`, and quoted words such as a commit message. A text given to a shell stays.
 */
function commandsOnly(command, powershell) {
  const joined = command.replace(powershell ? /`\n/g : /\\\n/g, "  ");
  const code = joined.replace(/<<-?[ \t]*(["']?)([\w-]+)\1([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2(?=[\s)"]|$)|$)/g, (all, _quote, _word, after, body, offset) => {
    const line = joined.slice(joined.lastIndexOf("\n", offset) + 1, offset) + after;
    if (RUNS_HEREDOC.test(line)) return all;
    const start = all.indexOf("\n") + 1;
    return all.slice(0, start) + blank(all.slice(start, start + body.length)) + blank(all.slice(start + body.length));
  });
  const quoted = powershell ? /"[^"]*"|'[^']*'/g : /\\["']|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g;
  return code.replace(quoted, (text, offset) => {
    if (text.length < 3) return text;
    const inside = text.slice(1, -1);
    if (RUNS_NEXT_TEXT.test(code.slice(Math.max(0, offset - 200), offset))) return `;${inside};`;
    // "$(…)" runs even between double quotes.
    if (text[0] === '"' && /\$\(|`/.test(inside)) return ` ${inside} `;
    // One word stays readable: "rm" -rf, git "push".
    return /^[\w./\\:-]+$/.test(inside) ? ` ${inside} ` : blank(text, "_");
  });
}

/** The line around the command found, whole when it is short. */
function lineAround(command, index) {
  const start = command.lastIndexOf("\n", index - 1) + 1;
  const end = command.indexOf("\n", index);
  const line = command.slice(start, end < 0 ? undefined : end).trimEnd();
  if (line.length <= MAX_LINE) return line.trim();
  const from = Math.max(0, Math.min(index - start - 20, line.length - MAX_LINE + 2));
  const cut = line.slice(from, from + MAX_LINE - 2);
  return `${from > 0 ? "…" : ""}${cut}${from + cut.length < line.length ? "…" : ""}`;
}

/** What needs care in a command: its kinds ("push", "delete", "deploy") and the lines to show. */
export function findRisks(tool, command) {
  if (!["Bash", "PowerShell"].includes(tool) || typeof command !== "string") return { risks: [], lines: [] };
  const source = command.replace(/\r\n/g, "\n");
  const risks = new Set();
  const lines = new Set();
  // Same length as the source, so a position found in one is the same place in the other.
  for (const part of commandsOnly(source, tool === "PowerShell").matchAll(/[^;&|(){}\n`]+/g)) {
    const found = risksOfWords(part[0].trim().split(/\s+/).filter(Boolean));
    if (found.length === 0) continue;
    for (const risk of found) risks.add(risk);
    lines.add(lineAround(source, part.index + part[0].search(/\S/)));
  }
  const shown = [...lines];
  if (shown.length > MAX_LINES) shown.splice(MAX_LINES - 1, Infinity, `… +${shown.length - MAX_LINES + 1}`);
  return { risks: [...risks], lines: shown };
}
