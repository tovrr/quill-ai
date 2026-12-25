// Finds, on the user's computer, the commands that need care: sending code, deleting files and
// putting something online. The whole command is read here; Nirlo only receives the lines found.
// It is a help for people of good faith, not a barrier: a script can hide a command.
// The commands that destroy data were chosen from the rules of shellfirm (Apache License 2.0,
// https://github.com/kaplanelad/shellfirm); they are rewritten here for whole words.

const MAX_LINES = 10;
const MAX_LINE = 500;

/** Run before the real command, with their options that take the next word: `sudo -u bob rm`, `npx vercel`. */
const PREFIXES = {
  sudo: ["-u", "--user", "-g", "--group", "-h", "--host", "-p", "--prompt", "-C", "--close-from", "-T", "-U", "-r", "-t", "-D", "--chdir", "-R", "--chroot"],
  doas: ["-u", "-C"],
  env: ["-u", "--unset", "-C", "--chdir"],
  timeout: ["-s", "--signal", "-k", "--kill-after"],
  nice: ["-n", "--adjustment"],
  ionice: ["-c", "-n", "-p"],
  stdbuf: ["-i", "-o", "-e"],
  time: ["-o", "-f"],
  xargs: ["-I", "-n", "-P", "-L", "-d", "-s", "-a", "-E", "--max-args", "--max-procs", "--delimiter", "--arg-file"],
  exec: ["-a"],
  npx: ["-p", "--package"],
  bunx: ["-p", "--package"],
  ...Object.fromEntries(["command", "builtin", "nohup", "setsid", "cross-env", "corepack", "pnpx", "then", "do", "else", "if", "elif", "while", "until", "!"].map((word) => [word, []])),
};
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Options of a tool that take the next word: in `pnpm --filter web deploy`, `web` is not the order. */
const PACKAGE_OPTIONS = ["--filter", "-F", "--filter-prod", "--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "--registry", "--tag", "--otp", "--loglevel", "--userconfig", "--cache", "--config"];
const VERCEL_OPTIONS = ["--cwd", "--token", "-t", "--scope", "-S", "--local-config", "-A", "--global-config", "-Q", "-e", "--env", "-b", "--build-env", "-m", "--meta"];
const GH_OPTIONS = ["-R", "--repo", "--hostname"];
const GIT_OPTIONS = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"];
const PUSH_OPTIONS = ["-o", "--push-option", "--receive-pack", "--exec", "--repo"];
/** `npx npx npx …`: nobody of good faith goes deeper. */
const MAX_DEPTH = 20;
const DELETES = new Set(["rm", "rmdir", "unlink", "shred", "del", "erase", "rd", "ri", "remove-item", "truncate", "wipefs", "dropdb"]);

/** Tools that manage something online or in a database: `aws s3 rb`, `gh repo delete`, `heroku apps:destroy`. */
const MANAGERS = new Set([
  "aws", "az", "gcloud", "gsutil", "bq", "doctl", "gh", "glab", "vercel", "vc", "netlify", "ntl", "fly", "flyctl", "heroku", "railway",
  "wrangler", "firebase", "supabase", "neon", "neonctl", "pscale", "turso", "kubectl", "helm", "terraform", "tofu", "terragrunt", "pulumi",
  "cdk", "serverless", "sls", "sam", "npm", "pnpm", "yarn", "prisma", "sequelize", "sequelize-cli", "typeorm", "drizzle-kit", "rails",
  "rake", "artisan", "manage.py", "django-admin", "flyway", "mysqladmin", "dbmate", "sqlx", "diesel",
]);
const DESTROYS = new Set(["delete", "destroy", "remove", "rm", "rb", "terminate", "drop", "purge", "wipe", "uninstall", "unpublish", "dropall"]);
/** The same for tools where `reset`, `flush` or `fresh` empties a database. */
const EMPTIES = /^(?:db:|migrate:)?(?:reset|flush|fresh|clean)$/i;
const DATABASE_TOOLS = new Set(["supabase", "prisma", "rails", "rake", "artisan", "manage.py", "django-admin", "flyway", "sqlx", "diesel"]);

/** Database clients, whose quoted text is read for the orders that erase data. */
const DATABASE_CLIENTS = new Set(["psql", "mysql", "mariadb", "sqlite3", "sqlcmd", "cockroach", "clickhouse", "clickhouse-client", "cqlsh", "mongo", "mongosh", "redis-cli"]);
const ERASES_DATA = /\bdrop\s+(?:database|table|schema|owned|keyspace|column|view|role|user)\b|\btruncate\s+\S|\bdelete\s+from\b|\bflush(?:all|db)\b|\.drop(?:Database)?\(|\.(?:deleteMany|remove)\(/i;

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
  kubectl: ["apply", "rollout"],
  helm: ["install", "upgrade"],
  terraform: ["apply"],
  tofu: ["apply"],
  pulumi: ["up"],
  cdk: ["deploy"],
  sam: ["deploy"],
  aws: ["deploy", "update-function-code", "update-service"],
  heroku: ["container:release"],
  supabase: ["push", "deploy"],
  eas: ["submit", "update"],
  cargo: ["publish"],
  gem: ["push"],
  twine: ["upload"],
};
/** `vercel` alone deploys, so its other commands are listed instead. */
const VERCEL_SAFE = new Set(["env", "logs", "log", "inspect", "ls", "list", "login", "logout", "whoami", "link", "pull", "dev", "build", "help", "teams", "switch", "projects", "project", "init", "git"]);

const isFlag = (word) => word.startsWith("-");
/** `/usr/bin/rm`, `vercel.cmd` and `vercel@latest` are `rm` and `vercel`. */
const toolName = (word) => word.split(/[\\/]/).pop().toLowerCase().replace(/(?<=.)@.*$/, "").replace(/\.(exe|cmd)$/, "");

/** Whether this option takes the next word. Short ones can be glued: `sudo -nu bob`. */
const takesNext = (word, options) => options.includes(word) || (/^-[A-Za-z]{2,}$/.test(word) && options.includes(`-${word.at(-1)}`));

/** The words that are neither options nor their values. */
function plainWords(words, options = []) {
  const plain = [];
  for (let at = 0; at < words.length; at++) {
    if (!isFlag(words[at])) plain.push(words[at]);
    else if (takesNext(words[at], options)) at++;
  }
  return plain;
}

/** One of a tool's words that destroys, alone or in a longer name: `delete`, `sites:delete`, `delete-stack`. */
function destroys(word) {
  if (!/^[\w.:-]+$/.test(word)) return false;
  const parts = word.toLowerCase().split(/[-:]/);
  const at = parts.findIndex((part) => DESTROYS.has(part));
  return at >= 0 && parts.slice(at + 1).every((part) => !part.includes("."));
}

/** `git push --dry-run` sends nothing. The word does not count in a comment, or as the value of an option. */
function pushesNothing(rest) {
  const comment = rest.findIndex((word) => word.startsWith("#"));
  const words = comment < 0 ? rest : rest.slice(0, comment);
  if (words.includes("--no-dry-run")) return false;
  return words.some((word, at) => ["--dry-run", "-n"].includes(word) && !(at > 0 && takesNext(words[at - 1], PUSH_OPTIONS)));
}

function gitDeletes(verb, rest) {
  if (["clean", "rm", "filter-branch", "filter-repo"].includes(verb)) return true;
  if (verb === "reset") return rest.includes("--hard");
  if (verb === "branch") return rest.some((word) => /^-[a-z]*D|^--delete$|^-d$/.test(word));
  if (verb === "stash") return ["clear", "drop"].includes(rest[0]);
  if (verb === "update-ref") return rest.includes("-d");
  // `git checkout .` and `git restore .` throw away every change not saved yet.
  return ["checkout", "restore"].includes(verb) && rest.some((word) => [".", "./", "*", ":/"].includes(word)) && !rest.includes("--staged");
}

function dockerDeletes(words, plain) {
  const order = plain.join(" ");
  return /^(system|volume) prune\b|^volume (rm|remove)\b/.test(order) || (/^(compose )?(.* )?down\b/.test(order) && words.some((word) => /^(-v|--volumes)$/.test(word)));
}

/** Whether a tool that manages things online, or a database, is asked to destroy one. */
function managerDeletes(name, words, plain) {
  if (!MANAGERS.has(name)) return false;
  if (name === "gh" && plain[0] === "api") return /(?:^| )(?:-X|--method)[ =]?DELETE\b/i.test(words.join(" "));
  // `gh pr create --title rm`: the order is in the first two words.
  if (name === "gh") return plainWords(words, GH_OPTIONS).slice(0, 2).some(destroys);
  // `npm rm lodash` changes the project's packages, and can be undone.
  if (["npm", "pnpm", "yarn"].includes(name)) return plain.includes("unpublish");
  if (/^(--force-reset|--accept-data-loss)$/m.test(words.join("\n")) || (name === "drizzle-kit" && words.includes("--force"))) return true;
  const orders = plain.slice(0, 5);
  return orders.some(destroys) || (DATABASE_TOOLS.has(name) && orders.some((word) => EMPTIES.test(word)));
}

/** The words from the real command on: without `sudo -u bob`, `A=b` or `timeout -s KILL 60`. */
function withoutPrefixes(words) {
  let options = [];
  let at = 0;
  for (; at < words.length; at++) {
    const name = toolName(words[at]);
    // `command -v rm` only tells where `rm` is.
    if (name === "command" && /^-[vV]$/.test(words[at + 1] ?? "")) return [];
    if (Object.hasOwn(PREFIXES, name)) options = PREFIXES[name];
    else if (isFlag(words[at])) at += takesNext(words[at], options) ? 1 : 0;
    else if (!/^(?:[A-Za-z_]\w*=|[\d.]+[smhd]?$)/.test(words[at])) break;
  }
  return words.slice(at);
}

function risksOfWords(all, depth = 0) {
  const words = withoutPrefixes(all);
  if (words.length === 0 || depth > MAX_DEPTH) return [];
  // `python manage.py flush`, `php artisan db:wipe`: the script is the tool.
  if (/^(python[\d.]*|php|ruby|bundle)$/.test(toolName(words[0])) && MANAGERS.has(toolName(words[words[1] === "exec" ? 2 : 1] ?? ""))) words.splice(0, words[1] === "exec" ? 2 : 1);
  const name = toolName(words[0]);
  const rest = words.slice(1);
  const plain = plainWords(rest);

  if (DELETES.has(name) || name.startsWith("mkfs")) return ["delete"];
  if (name === "dd") return rest.some((word) => /^of=\/dev\/(?!null\b)/.test(word)) ? ["delete"] : [];
  if (name === "rsync") return rest.some((word) => word.startsWith("--delete")) ? ["delete"] : [];
  if (name === "crontab") return rest.includes("-r") ? ["delete"] : [];
  if (name === "find") {
    const run = rest.findIndex((word) => /^-(exec|execdir|ok)$/.test(word));
    return rest.includes("-delete") || (run >= 0 && risksOfWords(rest.slice(run + 1), depth + 1).includes("delete")) ? ["delete"] : [];
  }
  if (name === "git") {
    // `git -C folder -c name=value push`: these options take the next word.
    let at = 0;
    while (at < rest.length && isFlag(rest[at])) at += GIT_OPTIONS.includes(rest[at]) ? 2 : 1;
    if (rest[at] === "push") return pushesNothing(rest.slice(at + 1)) ? [] : ["push"];
    return gitDeletes(rest[at], rest.slice(at + 1)) ? ["delete"] : [];
  }
  if (name === "docker-compose" || name === "docker") {
    if (dockerDeletes(rest, plain)) return ["delete"];
  }
  if (managerDeletes(name, rest, plain)) return ["delete"];
  if (name === "gh") {
    return /^(pr merge|release create|workflow run)$/.test(plainWords(rest, GH_OPTIONS).slice(0, 2).join(" ")) ? ["deploy"] : [];
  }
  if (PACKAGE_MANAGERS.has(name)) {
    const orders = plainWords(rest, PACKAGE_OPTIONS);
    // `yarn workspace web deploy` runs the rest in the package `web`.
    if (orders[0] === "workspace") orders.splice(0, 2);
    if (["dlx", "exec", "x"].includes(orders[0])) return risksOfWords(["npx", ...rest.slice(rest.indexOf(orders[0]) + 1)], depth + 1);
    const script = orders[0] === "run" ? orders[1] : orders[0];
    return script === "publish" || /^deploy\b/.test(script ?? "") ? ["deploy"] : [];
  }
  if (name === "vercel" || name === "vc") {
    const asksOnly = rest.some((word) => ["--version", "-v", "--help", "-h"].includes(word));
    return asksOnly || VERCEL_SAFE.has(plainWords(rest, VERCEL_OPTIONS)[0]) ? [] : ["deploy"];
  }
  return Object.hasOwn(DEPLOYS, name) && plain.some((word) => DEPLOYS[name].includes(word)) ? ["deploy"] : [];
}

const SHELL = /(?:^|[\s;&|(/\\])(?:bash|sh|zsh|dash|ksh|pwsh|powershell)(?:\.exe)?/.source;
const RUNS_NEXT_TEXT = new RegExp(`${SHELL}\\s(?:[^"'\\n]*\\s)?-\\w*c(?:ommand)?\\s*$|\\beval\\s*$|\\bssh\\s[^"'\\n]*$`, "i");
const RUNS_HEREDOC = new RegExp(`${SHELL}\\b|\\bssh\\s`, "i");

const blank = (text, filler = " ") => text.replace(/[^\n]/g, filler);

/**
 * Blanks the content of files written with `<<EOF`, but not a text given to a shell. Read line by
 * line, once. Without its closing word, it is not taken for a content: `1<<2` is a sum.
 */
function withoutHeredocs(text) {
  const lines = text.split("\n");
  /** For each word that starts a line, the lines it starts. */
  const starts = new Map();
  lines.forEach((line, at) => {
    const word = /^[ \t]*([\w-]+)(?=[\s)"]|$)/.exec(line)?.[1];
    if (!word) return;
    if (!starts.has(word)) starts.set(word, []);
    starts.get(word).push(at);
  });
  for (let at = 0; at < lines.length; at++) {
    const mark = /(?<!<)<<-?[ \t]*(["']?)([\w-]+)(?![\w-])\1/.exec(lines[at]);
    if (!mark || RUNS_HEREDOC.test(lines[at].replace(mark[0], () => " "))) continue;
    const ends = starts.get(mark[2]) ?? [];
    while (ends.length > 0 && ends[0] <= at) ends.shift();
    if (ends.length === 0) continue;
    const end = ends[0];
    for (let inside = at + 1; inside < end; inside++) lines[inside] = blank(lines[inside]);
    lines[end] = lines[end].replace(/^[ \t]*[\w-]+/, (word) => blank(word));
    at = end - 1;
  }
  return lines.join("\n");
}

/**
 * The command with the same length and lines, but without what is only text: the content of files
 * written with `<<EOF`, and quoted words such as a commit message. A text given to a shell stays.
 */
function commandsOnly(command, powershell) {
  const joined = command.replace(powershell ? /`\n/g : /\\\n/g, "  ");
  const code = withoutHeredocs(joined);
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

/**
 * What needs care in a command: its kinds ("push", "delete", "deploy") and the lines to show.
 * `whole` tells that these lines are the full command: only then can an approval in Nirlo stand
 * for the question of Claude Code.
 */
export function findRisks(tool, command) {
  if (!["Bash", "PowerShell"].includes(tool) || typeof command !== "string") return { risks: [], lines: [], whole: false };
  const source = command.replace(/\r\n/g, "\n");
  const risks = new Set();
  const lines = new Set();
  const clean = commandsOnly(source, tool === "PowerShell");
  // Same length as the source, so a position found in one is the same place in the other.
  for (const part of clean.matchAll(/[^;&|(){}\n`]+/g)) {
    const words = part[0].trim().split(/\s+/).filter(Boolean);
    if (words.some((word) => DATABASE_CLIENTS.has(toolName(word)))) {
      // The orders are in quotes, or in the lines after `<<`.
      const text = part[0].includes("<<") ? source.slice(part.index) : source.slice(part.index, part.index + part[0].length);
      const order = ERASES_DATA.exec(text);
      if (order) {
        risks.add("delete");
        lines.add(lineAround(source, part.index + order.index));
      }
    }
    const found = risksOfWords(words);
    if (found.length === 0) continue;
    for (const risk of found) risks.add(risk);
    lines.add(lineAround(source, part.index + part[0].search(/\S/)));
  }
  const shown = [...lines];
  if (shown.length > MAX_LINES) shown.splice(MAX_LINES - 1, Infinity, `… +${shown.length - MAX_LINES + 1}`);
  // A hidden character (one that reverses the text, for example) could show another command.
  const whole = shown.join("\n") === command.trim() && !/[^\P{C}\n]/u.test(command.trim());
  return { risks: [...risks], lines: shown, whole };
}
