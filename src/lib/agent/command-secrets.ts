/**
 * Takes the secrets out of a shell command, or of an error message that quotes one, before it is
 * stored. It reads the names that announce a secret (variables, options, headers) and the options
 * that hold one in common programs. It is a filter, not a shell: in doubt it hides too much rather
 * than too little. It runs on every stored text: keep at most one GAP in a pattern.
 */

const HIDDEN = "[redacted]";

/** Only this much of a command is read; the rest is dropped before any pattern runs. */
export const MAX_COMMAND_LENGTH = 1000;

// The rest of the same command: up to a pipe, `;` or `&` outside quotes.
const GAP = String.raw`(?:"[^"]*"|'[^']*'|[^|;&"'])*?`;
// A word in the middle of a pattern. The end of a secret is found by `wordEnd`, which knows more.
const INNER_WORD = String.raw`(?:"(?:[^"\\]|\\.)*(?:"|$)|'[^']*(?:'|$)|\\.|[^\s"'\\])+`;

/** A name that ends like a secret's, also when its words are glued: PGPASS, DB_PW, HTTP_AUTH, GH_PAT. */
const SECRET_ENDING =
  /(?:(?<!com|by|tres)pass|passwords?|passwd|passphrase|passcode|passin|passout|pwd|secrets?|credentials?|authorization|cookies?|jwt|api-?key|(?:^|[_-])(?:pw|pat)|auth|token)$/i;

// "…-key" and "…_key", but for the ordinary ones: cache_key, --sort-key.
const SECRET_KEY = /(?<!(?:^|[_-])(?:cache|sort|partition|primary|foreign|idempotency))[_-]key$/i;

// ─── Reading quotes ──────────────────────────────────────────────────────────────────────

/** For each position, the quote that is open there ("" for none). An apostrophe (can't) opens none. */
function openQuotes(text: string): string[] {
  const open: string[] = [];
  let quote = "";
  for (let at = 0; at <= text.length; at++) {
    open[at] = quote;
    const char = text[at];
    if (char === "\\" && quote !== "'") open[++at] = quote;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || (char === "'" && !/^[a-z]'(?:t|s|re|ve|ll|d|m)(?![\w'])/i.test(text.slice(at - 1, at + 4)))) quote = char;
  }
  return open;
}

/** Where `closing` next stands, not escaped, or -1. Nothing is escaped between single quotes. */
function findQuote(text: string, closing: string, from: number): number {
  for (let at = from; at < text.length; at++) {
    if (text[at] === closing) return at;
    if (text[at] === "\\" && closing === '"') at++;
  }
  return -1;
}

/**
 * The end of the shell word that starts at `start`, inside `quote` when one is open there. A quote
 * that is never closed runs to the end: the text may have been cut short.
 */
function wordEnd(text: string, start: number, quote: string, breaks: RegExp): number {
  const limit = quote ? findQuote(text, quote, start) : -1;
  const last = limit < 0 ? text.length : limit;
  let at = start;
  while (at < last && !breaks.test(text[at])) {
    const char = text[at];
    let close = at;
    if (char === "\\" && text[at + 1] === '"' && quote === '"') close = text.indexOf('\\"', at + 2) + 1 || last;
    else if (char === "\\") close = at + 1;
    else if (char === '"' || char === "'") close = findQuote(text, char, at + 1);
    else if (char === "$" && text[at + 1] === "(") close = text.indexOf(")", at);
    at = close < 0 ? last : close + 1;
  }
  if (at < last || limit < 0 || /[\s,;|&)\]}]/.test(text[last + 1] ?? " ")) return Math.min(at, last);
  // The word goes on after the quote closes: -u'ana:x' inside single quotes.
  return wordEnd(text, last + 1, "", breaks);
}

const SHELL_BREAKS = /[\s|;&]/;

/** Hides the word after each match of `prefix`, if `isSecret` agrees. */
function hideAfter(
  text: string,
  prefix: RegExp,
  isSecret: (match: RegExpExecArray, value: string) => boolean = () => true,
  breaks = SHELL_BREAKS,
): string {
  const open = openQuotes(text);
  const search = new RegExp(prefix.source, prefix.flags);
  let out = "";
  let read = 0;
  for (let match = search.exec(text); match; match = search.exec(text)) {
    const start = match.index + match[0].length;
    const end = wordEnd(text, start, open[start], breaks);
    if (end > start && isSecret(match, text.slice(start, end))) {
      out += text.slice(read, start) + HIDDEN;
      read = end;
      search.lastIndex = end;
    } else {
      search.lastIndex = match.index + 1;
    }
  }
  return out + text.slice(read);
}

// ─── Programs ────────────────────────────────────────────────────────────────────────────

// Options between two words of a command: gh --repo a/b secret --env prod set
const OPTIONS = String.raw`(?:\s+-\S+(?:\s+(?:"[^"]*"|'[^']*'|[^\s"'-]\S*))?)*`;

type Rule = { program: string; option: string };

/** Programs whose short option holds a secret. `option` ends where the value starts. */
const RULES: Rule[] = [
  // Glued only: `mysql -p mydb` asks for the password and names a database.
  { program: String.raw`(?:mysql|mariadb)[\w-]*`, option: String.raw`-p(?=\S)` },
  { program: "(?:7z[ar]?|rar|unrar)", option: String.raw`-h?p(?=\S)` },
  { program: "(?:sshpass|snowsql)", option: String.raw`-p\s*` },
  // docker login, helm registry login, az login… but not the host of `ssh login -p 22`.
  { program: String.raw`(?<=\s)(?<!\b(?:ssh|scp|sftp|mosh)(?:\s+-[bcDEeFIiJLlmOopQRSWw]\s+[^\s-]\S*|\s+-\S+)*\s+)login`, option: String.raw`-p\s*` },
  { program: "(?:redis|valkey|keydb)-cli", option: String.raw`-a\s*` },
  { program: String.raw`(?:mongo\w*|cqlsh)`, option: String.raw`-p\s*` },
  { program: "(?:zip|unzip|sqlcmd|bcp)", option: String.raw`-\w*P\s*` },
  { program: "(?:https?|xh)", option: String.raw`-\w*a\s*` },
  { program: "curl", option: String.raw`-[\w#]*b\s*` },
  { program: String.raw`ldap\w+`, option: String.raw`-\w*w\s*` },
  { program: "(?:smbclient|rpcclient)", option: String.raw`-U\s*` },
  { program: "lftp", option: String.raw`-u\s*` },
  { program: "openssl", option: String.raw`-[kK]\s+` },
  { program: "influx", option: String.raw`-t\s*` },
  { program: String.raw`gh${OPTIONS}\s+secret${OPTIONS}\s+set`, option: String.raw`(?:-b\s*|--body(?:\s+|=))` },
  // The value has no option: rabbitmqctl add_user ana <password>, htpasswd -b file ana <password>
  { program: "rabbitmqctl", option: String.raw`(?:add_user|change_password)\s+\S+\s+` },
  { program: "htpasswd", option: String.raw`-\w*b\w*\s+\S+\s+\S+\s+` },
  { program: "vault", option: String.raw`login\s+(?!-)` },
  { program: "kubectl", option: String.raw`--from-literal[=\s][^=\s]+=` },
];

const PROGRAM_OPTIONS = RULES.map(
  ({ program, option }) => new RegExp(String.raw`((?<![\w.-])${program}(?:\.exe)?(?=\s)${GAP}\s${option})`, "g"),
);

// net user ana <password>, net use Z: \\host\share <password>, cmdkey /pass:<password>
const WINDOWS = [
  /(?<![\w.-])net1?(?:\.exe)?\s+user(?:\s+\/\S+)*\s+(?!\/)(?:"[^"]*"|\S+)(?:\s+\/\S+)*\s+(?![/*<>])/gi,
  /(?<![\w.-])net1?(?:\.exe)?\s+use(?:\s+(?:\w:|\*|\/\S+))*\s+\\\\\S+(?:\s+\/\S+)*\s+(?![/*<>])/gi,
  /\s\/pass(?:word)?:/gi,
];

// NAME=value, $env:NAME = "value", "name": "value", Header-Name: value
const NAMED = new RegExp(
  String.raw`(?<![\w-])([A-Za-z_][\w.-]{0,80})((?:\\?["'])?\s{0,3}={1,2}\s{0,3}|\\?["']\s{0,3}:\s{0,3}|:\s{1,3}|:(?=\\))`,
  "g",
);
const HEADER = /(?<![\w-])((?:proxy-)?authorization(?:\\?["'])?\s{0,3}[:=]\s{0,3}(?:(?:basic|bearer|digest|token|apikey)\s+)?)/gi;
// The same in a message, whose prose also has colons ("duplicate key: users_pkey"). JSON is masked
// by redactErrorMessage, which keeps its quotes. "pass=12, fail=3" counts tests.
const ASSIGNED = /(?<![\w-])(?!pass=\d{1,4}(?:[,\s]|$))([A-Za-z_][\w.-]{0,80})(?:=|(?<=\$env:[\w.-]{1,81})\s{0,3}=\s{0,3}|(?<=["'][\w.-]{1,81}):\s{1,3})/g;
const OPTION = /(\s--?)([A-Za-z][\w-]{0,60})(?:\s+|=)(?!-)/g;
// aws configure set aws_secret_access_key <value>, npm config set //host/:_authToken <value>, setx NAME <value>
const SET = /\b(?:set|setx)\s+(?:-\w+\s+)*(\S+)\s+/g;
// In a message, not "set api_key failed": a bare "set" needs a path (//host/:_authToken) or an option.
const CONFIG_SET = new RegExp(
  String.raw`\b(?:(?:config(?:ure)?|npm|pnpm|yarn)${OPTIONS}\s+set|setx|set(?=\s+(?:-\w|\S*[:/])))\s+(?:-\w+\s+)*(\S+)\s+`,
  "g",
);
// What reads a secret from its input: docker login --password-stdin, sudo -S, gh secret set…
const READS_SECRET = String.raw`(?:-stdin\b|\bsudo\s+(?:-\w+\s+)*-\w*S|passwd\b|--with-token\b|passphrase-fd\b|\benv\s+add\b|\bsecrets?\b)`;
const READER = new RegExp(READS_SECRET);
const SEARCHES = /^\s*(?:sudo\s+)?(?:[efz]?grep|git\s+grep|sed|g?awk|rg|ag|ack|findstr|Select-String|sls)(?![\w.-])/i;
// sudo -S <<< <secret>
const HERE_STRING = new RegExp(String.raw`(${READS_SECRET}[^\n]*?<<<\s*)`, "g");

/** The text of a command after `echo`, cut at its pipes, up to the `;` or `&` that ends it. */
function pipeline(text: string): string[] {
  const stages: string[] = [];
  let quote = "";
  let depth = 0;
  let from = 0;
  let at = 0;
  for (; at < text.length; at++) {
    const char = text[at];
    if (char === "\\" && quote !== "'") at++;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (char === "|" && text[at + 1] !== "|") {
      stages.push(text.slice(from, at));
      from = at + 1;
      if (text[from] === "&") at++;
    } else if (char === ";" || char === "|" || (char === "&" && text[at - 1] !== ">" && text[at + 1] !== ">")) break;
  }
  return [...stages, text.slice(from, at)];
}

/** echo <secret> | docker login --password-stdin */
function maskPiped(command: string): string {
  let out = "";
  let read = 0;
  for (const match of command.matchAll(/\b(?:echo|printf)\s/g)) {
    if (match.index < read) continue;
    const start = match.index + match[0].length;
    const [value, ...readers] = pipeline(command.slice(start));
    if (!readers.some((reader) => READER.test(reader) && !SEARCHES.test(reader))) continue;
    out += `${command.slice(read, start)}${HIDDEN} `;
    read = start + value.length;
  }
  return out + command.slice(read);
}

// ─── -u name:password ────────────────────────────────────────────────────────────────────

// The value runs to the next space outside quotes, whatever it holds.
const USER_BREAKS = /\s/;
const USER = /\s(?:-u|--(?:proxy-)?user)(?:\s+|=)?/g;
// curl also groups its short options (-sSu) and has -U for a proxy.
const CURL_USER = new RegExp(String.raw`(?<![\w.-])curl(?:\.exe)?(?=\s)${GAP}\s-[A-Za-z#]*[uU]\s*`, "g");
// Something other than closing quotes after the colon.
const PAIR = /:(?!(?:\\?["'])*$)/;

// docker run -u user:group: the options of docker itself, before the image or the container. The
// options that take a value are listed: after any other, a word is the image and ends the match.
const CONTAINER_VALUE = String.raw`(?:-[pvewhlmufnHc]|--(?:publish|name|volume|env|env-file|workdir|network|net|entrypoint|hostname|mount|label|platform|cpus|memory|restart|add-host|device|gpus|pull|cap-add|cap-drop|security-opt|shm-size|tmpfs|ulimit|dns|expose|group-add|file|project-name|profile|context|index|user))`;
const CONTAINER_OPTIONS = String.raw`(?:\s+(?:${CONTAINER_VALUE}\s+(?!-)${INNER_WORD}|-\S+))*`;
const CONTAINER = new RegExp(
  String.raw`(?<![\w.-])(?:docker|podman|nerdctl)(?:-compose)?${CONTAINER_OPTIONS}(?:\s+(?:compose|container)${CONTAINER_OPTIONS})?\s+(?:run|exec|create)${CONTAINER_OPTIONS}$`,
);
const COPY = /(?<![\w.-])(?:rsync|scp)(?:\s+-\S+)*$/;

const GROUP_PAIR = /^["']?[a-z_][a-z0-9_-]{0,31}:[a-z_][a-z0-9_-]{0,31}["']?$/;

/** A pair of ids, a date format, an address, a container's user:group or rsync's host:/path. */
function isPlainPair(option: string, value: string, before: string): boolean {
  if (/^["']?(?:\d+:\d+["']?$|\+%|\w+:\/\/)/.test(value)) return true;
  if (GROUP_PAIR.test(value) && CONTAINER.test(before)) return true;
  return /^\s-u\s+$/.test(option) && /^["']?[^:]*:[/~]/.test(value) && COPY.test(before);
}

/** Hides the value of -u and --user when it is a name:password pair. */
function maskUserOption(text: string): string {
  const curl = hideAfter(text, CURL_USER, (_, value) => PAIR.test(value), USER_BREAKS);
  return hideAfter(
    curl,
    USER,
    (match, value) => PAIR.test(value) && !isPlainPair(match[0], value, curl.slice(0, match.index)),
    USER_BREAKS,
  );
}

// ─── SQL ─────────────────────────────────────────────────────────────────────────────────

// ALTER USER ana PASSWORD 'x', CREATE USER ana IDENTIFIED BY 'x', PASSWORD('x'), SET PASSWORD FOR ana = 'x'
const SQL_PASSWORD =
  /\b(?:password(?:\s+for\s+\S+\s*=)?(?:\s+|\s*\(\s*)|identified\s+(?:with\s+\S+\s+)?(?:by|as)\s+(?:(?:password|values)\s+)?)[EN]?(?='\\''|\\?["']|\$\w*\$)/gi;
const SQL_BARE_PASSWORD =
  /(?<=\b(?:(?:create|alter)\s+(?:user|role)|grant|connect\s+to|set\s+role)\s[^;]{0,200})\bidentified\s+by\s+(?=[^\s"'\\$[])/gi;

/** Hides a quoted SQL password, whichever way its quote is written inside the shell's own quotes. */
function maskSqlPassword(text: string): string {
  const open = openQuotes(text);
  let out = "";
  let read = 0;
  for (const match of text.matchAll(SQL_PASSWORD)) {
    const start = match.index + match[0].length;
    const mark = /^(?:'\\''|\\?["']|\$\w*\$)/.exec(text.slice(start, start + 40))?.[0];
    // A quote that closes the one already open is not the start of a password.
    if (!mark || match.index < read || mark === open[start]) continue;
    let end = text.indexOf(mark, start + mark.length);
    // SQL writes a quote inside a text twice.
    while (mark === "'" && end >= 0 && text[end + 1] === "'") end = text.indexOf(mark, end + 2);
    out += text.slice(read, start) + HIDDEN;
    read = end < 0 ? text.length : end + mark.length;
  }
  return hideAfter(out + text.slice(read), SQL_BARE_PASSWORD);
}

// ─── Names ───────────────────────────────────────────────────────────────────────────────

/** Hides the value after each match of `names`, up to the quote that was open before the name. */
function hideNamed(command: string, names: RegExp, isSecret: (name: string) => boolean): string {
  const open = openQuotes(command);
  let out = "";
  let read = 0;
  for (const match of command.matchAll(names)) {
    const start = match.index + match[0].length;
    if (match.index < read || !isSecret(match[1])) continue;
    const quote = command[match.index - 1];
    let end = start;
    // -H 'Authorization: token x y': all of it, unless the value has quotes of its own (JSON).
    if ((quote === '"' || quote === "'") && !/["']/.test(match[0])) {
      while (end < command.length && command[end] !== quote) end += quote === '"' && command[end] === "\\" ? 2 : 1;
      end = Math.min(end, command.length);
      // "curl -H \"Cookie: a\" x": the quote is one inside another.
      const escaped = command[match.index - 2] === "\\" ? command.indexOf(`\\${quote}`, start) : -1;
      if (escaped >= 0 && escaped < end) end = escaped;
    } else {
      // "name":"value": the quote after the colon opens the value, even when an earlier one is missing.
      const opens = /["']\s*:/.test(match[0]) && command[start] === open[start];
      end = wordEnd(command, start, opens ? "" : open[start], SHELL_BREAKS);
    }
    if (end === start) continue;
    out += command.slice(read, start) + HIDDEN;
    read = end;
  }
  return out + command.slice(read);
}

const QUOTED_TEXT = /\b(?:params:|value:|text:|(?:set-)?cookie\s{0,8}:)/gi;

const MORE_VALUES = /^\s*[;&|]{1,2}\s*[\w.-]+=[^\s;&|]*/;

/** A quoted part of a command, read once however many names it holds. */
type QuotedPart = { limit: number; at: number; opened: string; left: Record<string, number> };

function quotedPart(text: string, from: number, limit: number): QuotedPart {
  const left: Record<string, number> = { "'": 0, '"': 0 };
  for (let i = from; i < limit; i++) if (text[i] === "'" || text[i] === '"') left[text[i]]++;
  return { limit, at: from, opened: "", left };
}

/**
 * Where a quote opened inside another one ends: bash -c "curl -H 'Cookie: a' x". -1 for none.
 * Goes on from where it was in `part`, so `at` only grows.
 */
function innerQuoteEnd(text: string, part: QuotedPart, at: number): number {
  const { limit } = part;
  for (; part.at < at; part.at++) {
    const char = text[part.at];
    if (char !== "'" && char !== '"') continue;
    part.left[char]--;
    if (part.opened) part.opened = part.opened === char ? "" : part.opened;
    else if (/[\s=(\\]/.test(text[part.at - 1] ?? "")) part.opened = char;
  }
  const { opened } = part;
  if (!opened) return -1;
  // The quotes left after it go in pairs, or it is not the one that closes: 'Cookie: 'a' b'.
  let left = part.left[opened];
  for (let i = at; i < limit; i++) {
    if (text[i] === opened && --left % 2 === 0 && /[\s;|&)\\"']/.test(text[i + 1] ?? " ")) return text[i - 1] === "\\" ? i - 1 : i;
  }
  return -1;
}

/**
 * Hides what follows `Text:`, `Value:`, `params:` and `Cookie:` in a command, up to the end of its
 * quotes: what comes after them is still a command its owner has to read.
 */
export function maskQuotedText(command: string): string {
  const open = openQuotes(command);
  // A quote never closed: nobody can tell where the text ends.
  const unclosed = open[command.length] !== "";
  let out = "";
  let read = 0;
  let part: QuotedPart | null = null;
  for (const match of command.matchAll(QUOTED_TEXT)) {
    // As in error messages: "text:" is an ordinary word, "Text:" comes before what a model wrote.
    if (match.index < read || /^(?:value|text):/.test(match[0])) continue;
    const start = match.index + match[0].length;
    const quote = open[start];
    let end = quote ? start : wordEnd(command, start, "", /[|;&]/);
    // Without quotes, `Cookie: a=b; c=d` reads as two commands: what looks like one more value is hidden too.
    if (!quote) for (let more = MORE_VALUES.exec(command.slice(end)); more; more = MORE_VALUES.exec(command.slice(end))) end += more[0].length;
    if (quote) {
      if (!part || part.limit < start) {
        const closes = findQuote(command, quote, start);
        let from = match.index;
        while (from > 0 && open[from - 1] === quote) from--;
        part = quotedPart(command, from, closes < 0 ? command.length : closes);
      }
      const { limit } = part;
      const found = limit < command.length ? limit : -1;
      const inner = innerQuoteEnd(command, part, match.index);
      // The word can go on after its quote closes: 'Cookie: a='"$B".
      const goesOn = found >= 0 && !/[\s;|&)\]}]/.test(command[found + 1] ?? " ");
      end = inner >= 0 ? inner : goesOn ? wordEnd(command, found + 1, "", SHELL_BREAKS) : limit;
    }
    if (unclosed) end = command.length;
    while (end > start && command[end - 1] === " ") end--;
    if (end <= start) continue;
    out += `${command.slice(read, start)} ${HIDDEN}`;
    read = end;
  }
  return out + command.slice(read);
}

/** What is safe to look for in a command and in the prose of an error message alike. */
function maskCommon(text: string): string {
  let out = hideAfter(maskPiped(text), HERE_STRING);
  out = maskSqlPassword(hideNamed(out, HEADER, () => true));
  out = maskUserOption(out);
  for (const prefix of [...PROGRAM_OPTIONS, ...WINDOWS]) out = hideAfter(out, prefix);
  return hideAfter(out, OPTION, ([, dash, name], value) => {
    if (dash.trim() === "-" && name.length < 2) return false;
    // `sort --key=2` and `curl --key client.pem` are not secrets; a long opaque value is.
    if (/^keys?$/i.test(name)) return /^["']?[\w+/=-]{16,}["']?$/.test(value);
    return SECRET_ENDING.test(name) || SECRET_KEY.test(name);
  });
}

/** `isSecretKey` tells whether a name, split into words, is a secret's. */
export function maskCommand(command: string, isSecretKey: (name: string) => boolean): string {
  const isSecret = (name: string) => SECRET_ENDING.test(name) || isSecretKey(name);
  const out = maskCommon(command.slice(0, MAX_COMMAND_LENGTH));
  return hideNamed(hideAfter(out, SET, ([, name]) => isSecret(name)), NAMED, isSecret);
}

/** The commands quoted in an error message. Its prose keeps words such as "set password failed". */
export function maskQuotedCommand(message: string): string {
  const isSecret = (name: string) => SECRET_ENDING.test(name) || SECRET_KEY.test(name);
  const out = hideAfter(maskCommon(message), CONFIG_SET, ([, name]) => isSecret(name));
  return hideNamed(out, ASSIGNED, isSecret);
}
