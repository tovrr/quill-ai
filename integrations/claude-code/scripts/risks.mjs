// Finds, on the user's computer, the commands that need care: sending code, deleting files and
// putting something online. The whole command is read here; Nirlo only receives the lines found.
// It is a help for people of good faith, not a barrier: a script can hide a command.
// The commands that destroy data were chosen from the rules of shellfirm (Apache License 2.0,
// https://github.com/kaplanelad/shellfirm); they are rewritten here for whole words.

const MAX_LINES = 10;
const MAX_LINE = 500;

/**
 * The options of a tool: `takes` the next word, or `bare`. An option in neither list is read both
 * ways, so that a doubt asks its owner rather than finds nothing.
 */
const options = (takes = "", bare = "") => ({ takes: takes.split(" "), bare: bare.split(" ") });
const NPX = options("-p --package -w --workspace --registry --cache --userconfig", "-y --yes --no -q --quiet --no-install --bun --prefer-offline --prefer-online --offline --silent --workspaces");
const NONE = options();

/** Run before the real command: `sudo -u bob rm`, `npx vercel`. */
const PREFIXES = {
  sudo: options(
    "-u --user -g --group -h --host -p --prompt -C --close-from -T --command-timeout -U --other-user -r --role -t --type -D --chdir -R --chroot",
    "-A --askpass -b --background -B --bell -E --preserve-env -e --edit -H --set-home -i --login -K --remove-timestamp -k --reset-timestamp -l --list -N --no-update -n --non-interactive -P --preserve-groups -S --stdin -s --shell -V --version -v --validate",
  ),
  doas: options("-u -C", "-L -n -s"),
  env: options("-u --unset -C --chdir", "-i --ignore-environment -0 --null -v --debug"),
  timeout: options("-s --signal -k --kill-after", "--foreground --preserve-status -p -v --verbose"),
  nice: options("-n --adjustment"),
  ionice: options("-c --class -n --classdata -p --pid", "-t --ignore"),
  stdbuf: options("-i --input -o --output -e --error"),
  time: options("-o --output -f --format", "-p -l -h -a -v --portability --append --verbose"),
  xargs: options("-I -J -n -P -L -R -S -d -s -a -E --max-args --max-procs --max-lines --max-chars --delimiter --arg-file --process-slot-var", "-0 --null -r --no-run-if-empty -t --verbose -p --interactive -x --exit -o --open-tty -i -l -e"),
  exec: options("-a", "-c -l"),
  command: options("", "-p"),
  npx: NPX,
  bunx: NPX,
  pnpx: NPX,
  ...Object.fromEntries("builtin nohup setsid cross-env corepack then do else if elif while until !".split(" ").map((word) => [word, NONE])),
};
/** In `pnpm --filter web deploy`, `web` is not the order. `-w` takes a word for npm only. */
const PACKAGE_MANAGERS = {
  npm: options("--prefix -C -w --workspace --registry --tag --otp --loglevel --userconfig --globalconfig --cache --access --omit --include --script-shell", "-s --silent -g --global -f --force -y --yes --workspaces --if-present --ignore-scripts --dry-run"),
  pnpm: options("--filter -F --filter-prod -C --dir --registry --tag --otp --loglevel --reporter --store-dir --workspace-concurrency --access --publish-branch", "-w --workspace-root -r --recursive -s --silent --parallel --stream --if-present --no-git-checks --dry-run --force"),
  yarn: options("--cwd --registry --tag --otp --access --cache-folder --modules-folder", "-s --silent -W --offline --frozen-lockfile"),
  bun: options("--filter -F --cwd -c --config --env-file --registry --tag --otp --access", "--bun --silent --hot --watch --if-present --dry-run -b"),
};
const VERCEL_OPTIONS = options("--cwd --token -t --scope -S --team -T --local-config -A --global-config -Q -e --env -b --build-env -m --meta --regions --target", "-d --debug --no-color --prod -y --yes -c --confirm -f --force -p --public --prebuilt --with-cache --no-wait --skip-domain -l --logs");
const GH_OPTIONS = options("-R --repo --hostname");
const GIT_OPTIONS = options("-C -c --git-dir --work-tree --namespace --config-env --super-prefix --attr-source", "--no-pager -p -P --paginate --bare --no-replace-objects --literal-pathspecs --glob-pathspecs --noglob-pathspecs --icase-pathspecs --no-optional-locks --no-lazy-fetch --no-advice --exec-path --html-path --version -v --help -h");
const PUSH_OPTIONS = options("-o --push-option --receive-pack --exec --repo --recurse-submodules", "-v --verbose -q --quiet --progress --all --branches --mirror --tags --follow-tags -f --force --force-with-lease --force-if-includes --no-verify --no-force-with-lease -u --set-upstream -d --delete --prune --porcelain --atomic --thin --no-thin --signed --no-signed -4 --ipv4 -6 --ipv6 -n --dry-run");
/** `npx npx npx …`: nobody of good faith goes deeper, or writes so many options. */
const MAX_READINGS = 40;
const MAX_WORDS_READ = 200;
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

/** How far the next word to read can be: `[1]`, `[2]` when the option takes a word, or both in doubt. */
function steps(word, { takes, bare }) {
  if (word === "--" || word.includes("=") || bare.includes(word)) return [1];
  if (takes.includes(word)) return [2];
  if (word.startsWith("--")) return word.startsWith("--no-") ? [1] : [1, 2];
  // Short ones can be glued, with a value after the first that takes one: `-nu bob`, `-uroot`.
  let doubt = false;
  for (let at = 1; at < word.length; at++) {
    const option = `-${word[at]}`;
    if (takes.includes(option)) return at < word.length - 1 ? [1] : doubt ? [1, 2] : [2];
    if (!/[A-Za-z]/.test(word[at])) return [1];
    doubt ||= !bare.includes(option);
  }
  return doubt ? [1, 2] : [1];
}

/** Where the first word after the options can be, from `from` on. */
function firstPlain(words, from, known, budget) {
  const found = [];
  if (budget.left-- <= 0) return found;
  const todo = [from];
  const seen = new Set();
  for (let next = 0; next < todo.length && seen.size < MAX_WORDS_READ; next++) {
    const at = todo[next];
    if (at >= words.length || seen.has(at)) continue;
    seen.add(at);
    if (isFlag(words[at])) for (const step of steps(words[at], known)) todo.push(at + step);
    else found.push(at);
  }
  return found;
}

/** The first two words after the options, in each way to read them: `pr merge`. */
function firstTwo(words, known, budget) {
  return firstPlain(words, 0, known, budget).flatMap((at) => {
    const next = firstPlain(words, at + 1, known, budget);
    return next.length > 0 ? next.map((then) => [words[at], words[then]]) : [[words[at]]];
  });
}

/** Where the real command can start: after `sudo -u bob`, `A=b` or `timeout -s KILL 60`. */
function commandStarts(words, from, known, budget) {
  const found = [];
  if (budget.left-- <= 0) return found;
  const todo = [[from, known]];
  const seen = new Set();
  for (let next = 0; next < todo.length && seen.size < MAX_WORDS_READ; next++) {
    const [at, current] = todo[next];
    if (at >= words.length || seen.has(at)) continue;
    seen.add(at);
    const name = toolName(words[at]);
    if (Object.hasOwn(PREFIXES, name)) {
      // `command -v rm` only tells where `rm` is.
      if (name !== "command" || !/^-p?[vV]$/.test(words[at + 1] ?? "")) todo.push([at + 1, PREFIXES[name]]);
    } else if (isFlag(words[at])) {
      for (const step of current ? steps(words[at], current) : [1]) todo.push([at + step, current]);
    } else if (/^(?:[A-Za-z_]\w*=|[\d.]+[smhd]?$)/.test(words[at])) {
      todo.push([at + 1, current]);
    } else {
      found.push(at);
    }
  }
  return found;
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
  const end = rest.findIndex((word) => word === "--" || word.startsWith("#"));
  const words = end < 0 ? rest : rest.slice(0, end);
  if (words.includes("--no-dry-run")) return false;
  return words.some((word, at) => ["--dry-run", "-n"].includes(word) && !(at > 0 && isFlag(words[at - 1]) && steps(words[at - 1], PUSH_OPTIONS).includes(2)));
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
  return /(?:^| )(?:(?:system|volume) prune|volume (?:rm|remove))\b/.test(order) || (/(?:^| )down\b/.test(order) && words.some((word) => /^(-v|--volumes)$/.test(word)));
}

/** Whether a tool that manages things online, or a database, is asked to destroy one. */
function managerDeletes(name, words, plain, budget) {
  if (!MANAGERS.has(name)) return false;
  if (name === "gh") {
    // `gh pr create --title rm`: the order is in the first two words.
    const orders = firstTwo(words, GH_OPTIONS, budget);
    if (orders.some(([first]) => first === "api") && /(?:^| )(?:-X|--method)[ =]?DELETE\b/i.test(words.join(" "))) return true;
    return orders.some((order) => order.some(destroys));
  }
  // `npm rm lodash` changes the project's packages, and can be undone.
  if (["npm", "pnpm", "yarn"].includes(name)) return plain.includes("unpublish");
  if (/^(--force-reset|--accept-data-loss)$/m.test(words.join("\n")) || (name === "drizzle-kit" && words.includes("--force"))) return true;
  // The values of the options before the order are read as words too: one more for each option.
  const orders = [];
  let room = 5;
  for (const word of words) {
    if (isFlag(word)) room += word.includes("=") ? 0 : 1;
    else if (orders.push(word) >= room) break;
  }
  return orders.some(destroys) || (DATABASE_TOOLS.has(name) && orders.some((word) => EMPTIES.test(word)));
}

/** The script a package manager runs, or the command after `exec`: `pnpm --filter web exec vercel`. */
function packageRisks(words, from, known, budget) {
  return firstPlain(words, from, known, budget).flatMap((at) => {
    const order = words[at];
    if (["dlx", "exec", "x"].includes(order)) return risksOfWords(words, budget, at + 1, NPX);
    // `yarn workspace web deploy` runs the rest in the package `web`.
    if (order === "workspace") return firstPlain(words, at + 1, known, budget).flatMap((name) => packageRisks(words, name + 1, known, budget));
    const scripts = ["run", "run-script"].includes(order) ? firstPlain(words, at + 1, known, budget).map((script) => words[script]) : [order];
    return scripts.some((script) => script === "publish" || /^deploy\b/.test(script)) ? ["deploy"] : [];
  });
}

/** The risks of a command, whichever way its options are read. */
function risksOfWords(words, budget = { left: MAX_READINGS }, from = 0, known = undefined) {
  return commandStarts(words, from, known, budget).flatMap((at) => risksOfCommand(words.slice(at), budget));
}

function risksOfCommand(words, budget) {
  // `python manage.py flush`, `php artisan db:wipe`: the script is the tool.
  if (/^(python[\d.]*|php|ruby|bundle)$/.test(toolName(words[0])) && MANAGERS.has(toolName(words[words[1] === "exec" ? 2 : 1] ?? ""))) words.splice(0, words[1] === "exec" ? 2 : 1);
  const name = toolName(words[0]);
  const rest = words.slice(1);
  const plain = rest.filter((word) => !isFlag(word));

  if (DELETES.has(name) || name.startsWith("mkfs")) return ["delete"];
  if (name === "dd") return rest.some((word) => /^of=\/dev\/(?!null\b)/.test(word)) ? ["delete"] : [];
  if (name === "rsync") return rest.some((word) => word.startsWith("--delete")) ? ["delete"] : [];
  if (name === "crontab") return rest.includes("-r") ? ["delete"] : [];
  if (name === "find") {
    const run = rest.findIndex((word) => /^-(exec|execdir|ok)$/.test(word));
    return rest.includes("-delete") || (run >= 0 && risksOfWords(rest, budget, run + 1).includes("delete")) ? ["delete"] : [];
  }
  if (name === "git") {
    // `git -C folder -c name=value push`: these options take the next word.
    return firstPlain(rest, 0, GIT_OPTIONS, budget).flatMap((at) => {
      const after = rest.slice(at + 1);
      if (rest[at] === "push") return pushesNothing(after) ? [] : ["push"];
      return gitDeletes(rest[at], after) ? ["delete"] : [];
    });
  }
  if (name === "docker-compose" || name === "docker") {
    if (dockerDeletes(rest, plain)) return ["delete"];
  }
  if (managerDeletes(name, rest, plain, budget)) return ["delete"];
  if (name === "gh") {
    return firstTwo(rest, GH_OPTIONS, budget).some((order) => /^(pr merge|release create|workflow run)$/.test(order.join(" "))) ? ["deploy"] : [];
  }
  if (Object.hasOwn(PACKAGE_MANAGERS, name)) return packageRisks(rest, 0, PACKAGE_MANAGERS[name], budget);
  if (name === "vercel" || name === "vc") {
    const asksOnly = rest.some((word) => ["--version", "-v", "--help", "-h"].includes(word));
    const orders = firstPlain(rest, 0, VERCEL_OPTIONS, budget);
    return asksOnly || (orders.length > 0 && orders.every((at) => VERCEL_SAFE.has(rest[at]))) ? [] : ["deploy"];
  }
  return Object.hasOwn(DEPLOYS, name) && plain.some((word) => DEPLOYS[name].includes(word)) ? ["deploy"] : [];
}

const SHELL = /(?:^|[\s;&|(/\\])(?:bash|sh|zsh|dash|ksh|pwsh|powershell)(?:\.exe)?/.source;
const RUNS_NEXT_TEXT = new RegExp(`${SHELL}\\s(?:[^"'\\n]*\\s)?-\\w*c(?:ommand)?\\s*$|\\beval\\s*$|\\bssh\\s[^"'\\n]*$`, "i");
const RUNS_HEREDOC = new RegExp(`${SHELL}\\b|\\bssh\\s`, "i");

/** Stands for the quotes of one word, and is taken out once the words are split. */
const QUOTE = "\u0001";

/**
 * Where the output goes, or the input comes from: `git push>/dev/null`, `2> log rm x`. Read both
 * ways, as a backslash can keep the next space in the name (`> my\ log rm x`) or end a Windows folder.
 */
const REDIRECTIONS = [/(?:(?<=^|\s)\d+)?[<>]+[^\S\n]*[^\s<>]*/g, /(?:(?<=^|\s)\d+)?[<>]+[^\S\n]*(?:\\.|[^\s<>\\])*/g];
/** `A=\> git push` writes nowhere: after a backslash, the sign can be a character of the word. */
const ESCAPED_SIGN = /\\[^\s\\<>]*[<>]/;
const REAL_REDIRECTION = /(?:(?<=^|\s)\d+)?(?<!\\)[<>]+[^\S\n]*(?:\\.|[^\s<>\\])*/g;
/** `{fd}>log rm x` keeps the number of the open file in `fd`, and `{a[0]}>` in a list. */
const NAMED_REDIRECTION = /(?<=^|[\s;&|("'`])\{\w+(?:\[(?:[^\s[\]{}]|\[[^\s[\]{}]*\])+\])?\}(?=[<>])/gm;
/**
 * `>|` writes to a file, it is not a pipe. After an odd number of backslashes, its sign is only a
 * character. A command in a command is read twice by the shell, so any backslash counts in a second reading.
 */
const FORCED_REDIRECTIONS = [/>\|(?<=(?<!\\)(?:\\\\)*>\|)/g, /(?<!\\)>\|/g];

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
 * `${…}` and `{a,b}` are one word, and with `outer`, `$(…)` too: `git -C "$(pwd)" push`.
 */
function commandsOnly(command, powershell, outer, forced = FORCED_REDIRECTIONS[0]) {
  const joined = command.replace(powershell ? /`\n/g : /\\\n/g, "  ");
  const code = withoutHeredocs(joined);
  const quoted = powershell ? /"[^"]*"|'[^']*'/g : /\\["']|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g;
  const words = code.replace(quoted, (text, offset) => {
    if (text.length < 3) return text;
    const inside = text.slice(1, -1);
    if (RUNS_NEXT_TEXT.test(code.slice(Math.max(0, offset - 200), offset))) return `;${inside};`;
    // "$(…)" runs even between double quotes.
    if (text[0] === '"' && /\$\(|`/.test(inside)) return outer ? blank(text, "_") : ` ${inside} `;
    // One word stays readable, glued to what is around it: "rm" -rf, git "push", A="b".
    return /^[\w./\\:-]+$/.test(inside) ? QUOTE + inside + QUOTE : blank(text, "_");
  });
  const oneWord = (text) => "_".repeat(text.length);
  let read = words.replace(/\$?\{[^{}\s]*\}/g, oneWord);
  if (!powershell) read = read.replace(forced, ">>");
  if (!outer) return read;
  for (let depth = 0; depth < 5; depth++) read = read.replace(/\$\([^()]*\)/g, oneWord);
  return powershell ? read : read.replace(/`[^`\n]*`/g, oneWord);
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
  /** The lines found, by the place of the command in the source. */
  const places = new Map();
  const powershell = tool === "PowerShell";
  // Same length as the source, so a position found in one is the same place in the other. Read twice:
  // with what `$(…)` runs, then with `$(…)` as one word of the command around it. And again without
  // `{fd}` in front of a redirection: a reading more can only find more.
  const texts = powershell ? [source] : [source, source.replace(NAMED_REDIRECTION, (name) => blank(name))];
  const forced = source.includes("\\>|") ? FORCED_REDIRECTIONS : [FORCED_REDIRECTIONS[0]];
  const cleaned = texts.flatMap((text) => forced.flatMap((sign) => [false, true].map((outer) => commandsOnly(text, powershell, outer, sign))));
  for (const clean of new Set(cleaned)) {
    for (const part of clean.matchAll(/[^;&|(){}\n`]+/g)) {
      const commands = new Set(REDIRECTIONS.map((redirection) => part[0].replace(redirection, " ")));
      if (ESCAPED_SIGN.test(part[0])) commands.add(part[0]).add(part[0].replace(REAL_REDIRECTION, " "));
      const readings = [...commands].map((text) => text.split(/\s+/).map((word) => word.replaceAll(QUOTE, "")).filter(Boolean));
      if (readings.flat().some((word) => DATABASE_CLIENTS.has(toolName(word)))) {
        // The orders are in quotes, or in the lines after `<<`.
        const text = part[0].includes("<<") ? source.slice(part.index) : source.slice(part.index, part.index + part[0].length);
        const order = ERASES_DATA.exec(text);
        if (order) {
          risks.add("delete");
          places.set(part.index + order.index, lineAround(source, part.index + order.index));
        }
      }
      const found = readings.flatMap((words) => risksOfWords(words));
      if (found.length === 0) continue;
      for (const risk of found) risks.add(risk);
      const start = part.index + part[0].search(/\S/);
      places.set(start, lineAround(source, start));
    }
  }
  const lines = new Set([...places].sort(([a], [b]) => a - b).map(([, line]) => line));
  const shown = [...lines];
  if (shown.length > MAX_LINES) shown.splice(MAX_LINES - 1, Infinity, `… +${shown.length - MAX_LINES + 1}`);
  // A hidden character (one that reverses the text, for example) could show another command.
  const whole = shown.join("\n") === command.trim() && !/[^\P{C}\n]/u.test(command.trim());
  return { risks: [...risks], lines: shown, whole };
}
