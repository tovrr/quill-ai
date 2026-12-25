/**
 * Takes the secrets out of a shell command before it is stored. It reads the names that announce a
 * secret (variables, options, headers) and the options that hold one in common programs. It is a
 * filter, not a shell: in doubt it hides too much rather than too little.
 */

const HIDDEN = "[redacted]";

/** Only this much of a command is read; the rest is dropped before any pattern runs. */
export const MAX_COMMAND_LENGTH = 1000;

// One shell word, quotes included. A quote that is never closed runs to the end: the command may
// have been cut short.
const WORD = String.raw`(?:"(?:[^"\\]|\\.)*(?:"|$)|'[^']*(?:'|$)|\$\([^)]*\)?|\\.|[^\s"'\\|;&])+`;
// The rest of the same command: up to a pipe, `;` or `&` outside quotes.
const GAP = String.raw`(?:"[^"]*"|'[^']*'|[^|;&"'])*?`;

/** A name that ends like a secret's, also when its words are glued: PGPASS, DB_PW, HTTP_AUTH, GH_PAT. */
const SECRET_ENDING =
  /(?:(?<!com|by|tres)pass|passwords?|passwd|passphrase|passcode|passin|passout|pwd|secrets?|credentials?|authorization|cookies?|jwt|api-?key|(?:^|[_-])(?:pw|pat)|auth|token)$/i;

type Rule = { program: string; option: string };

/** Programs whose short option holds a secret. `option` ends where the value starts. */
const RULES: Rule[] = [
  // Glued only: `mysql -p mydb` asks for the password and names a database.
  { program: String.raw`(?:mysql|mariadb)[\w-]*`, option: String.raw`-p(?=\S)` },
  { program: "(?:7z[ar]?|rar|unrar)", option: String.raw`-h?p(?=\S)` },
  { program: "sshpass", option: String.raw`-p\s*` },
  // docker login, helm registry login, az login…
  // Not the host of `ssh login -p 22`.
  { program: String.raw`(?<!\b(?:ssh|scp|sftp|mosh)\s[^|;&]{0,200})(?<=\s)login`, option: String.raw`-p\s*` },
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
  { program: String.raw`gh\s+secret\s+set`, option: String.raw`(?:-b\s*|--body(?:\s+|=))` },
  // The value has no option: rabbitmqctl add_user ana <password>, htpasswd -b file ana <password>
  { program: "rabbitmqctl", option: String.raw`(?:add_user|change_password)\s+\S+\s+` },
  { program: "htpasswd", option: String.raw`-\w*b\w*\s+\S+\s+\S+\s+` },
  { program: "vault", option: String.raw`login\s+(?!-)` },
  { program: "kubectl", option: String.raw`--from-literal[=\s][^=\s]+=` },
];

const PROGRAM_OPTIONS = RULES.map(
  ({ program, option }) => new RegExp(String.raw`((?<![\w.-])${program}(?:\.exe)?(?=\s)${GAP}\s${option})${WORD}`, "g"),
);

// NAME=value, $env:NAME = "value", "name": "value", Header-Name: value
const NAMED = new RegExp(
  String.raw`(?<![\w-])([A-Za-z_][\w.-]{0,80})((?:\\?["'])?\s{0,3}={1,2}\s{0,3}|\\?["']\s{0,3}:\s{0,3}|:\s{1,3}|:(?=\\))`,
  "g",
);
const HEADER = /(?<![\w-])((?:proxy-)?authorization(?:\\?["'])?\s{0,3}[:=]\s{0,3})/gi;
const OPTION = new RegExp(String.raw`(\s--?)([A-Za-z][\w-]{0,60})(\s+|=)(?!-)(${WORD})`, "g");
// aws configure set aws_secret_access_key <value>, npm config set //host/:_authToken <value>, setx NAME <value>
const SET = new RegExp(String.raw`(\b(?:set|setx)\s+(?:-\w+\s+)*)(\S+)(\s+)(${WORD})`, "g");
// echo <secret> | docker login --password-stdin, sudo -S <<< <secret>
const READS_SECRET = String.raw`(?:-stdin\b|\bsudo\s+(?:-\w+\s+)*-\w*S|passwd\b|--with-token\b|passphrase-fd\b|\bcreate\s+secret\b|\benv\s+add\b|\bsecrets?\s+(?:versions\s+)?(?:set|create|add|put|import)\b)`;
const PIPED = new RegExp(String.raw`(\b(?:echo|printf)\s)(?:"[^"]*"|'[^']*'|>&|[^|;&"'])+(\|(?:>&|[^\n;&])*${READS_SECRET})`, "g");
const HERE_STRING = new RegExp(String.raw`(${READS_SECRET}[^\n]*?<<<\s*)${WORD}`, "g");

// -u name:password, in any program that is not known to give -u another meaning.
const USER = new RegExp(String.raw`(\s(?:-u\s+|--(?:proxy-)?user(?:\s+|=)))(${WORD})`, "g");
const CURL_USER = new RegExp(String.raw`((?<![\w.-])curl(?:\.exe)?(?=\s)${GAP}\s-[A-Za-z#]*[uU]\s*)(${WORD})`, "g");
const CONTAINERS = /(?<![\w.-])(?:docker(?:-compose)?|podman(?:-compose)?|nerdctl|kubectl|oc|crictl)(?![\w.-])[^|;&]*$/;

const COPIES = /(?<![\w.-])(?:rsync|scp)(?![\w.-])[^|;&]*$/;

/** A user:group pair, a date format, an address or a host:/path, not name:password. */
function isPlainPair(value: string, before: string): boolean {
  return /^["']?(?:\d+:\d+["']?$|\+%|\w+:\/\/)/.test(value) || CONTAINERS.test(before) || COPIES.test(before);
}

/** Hides the value after each match of `names`, up to the quote that was open before the name. */
function hideNamed(command: string, names: RegExp, isSecret: (name: string) => boolean): string {
  const word = new RegExp(WORD, "y");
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
    } else {
      word.lastIndex = start;
      end = word.exec(command) ? word.lastIndex : start;
    }
    if (end === start) continue;
    out += command.slice(read, start) + HIDDEN;
    read = end;
  }
  return out + command.slice(read);
}

/** `isSecretKey` tells whether a name, split into words, is a secret's. */
export function maskCommand(command: string, isSecretKey: (name: string) => boolean): string {
  const isSecret = (name: string) => SECRET_ENDING.test(name) || isSecretKey(name);
  let out = command.slice(0, MAX_COMMAND_LENGTH);
  out = out.replace(PIPED, `$1${HIDDEN} $2`).replace(HERE_STRING, `$1${HIDDEN}`);
  out = hideNamed(out, HEADER, () => true);
  for (const pattern of PROGRAM_OPTIONS) out = out.replace(pattern, `$1${HIDDEN}`);
  out = out.replace(OPTION, (all, dash: string, name: string, gap: string, value: string) => {
    // `sort --key=2` and `curl --key client.pem` are not secrets; a long opaque value is.
    const secret = /^keys?$/i.test(name) ? /^["']?[\w+/=-]{16,}["']?$/.test(value) : SECRET_ENDING.test(name) || /-key$/i.test(name);
    return secret && !(dash.trim() === "-" && name.length < 2) ? `${dash}${name}${gap}${HIDDEN}` : all;
  });
  out = out.replace(CURL_USER, (all, before: string, value: string) => (value.includes(":") ? before + HIDDEN : all));
  out = out.replace(USER, (all, before: string, value: string, offset: number, whole: string) =>
    value.includes(":") && !isPlainPair(value, whole.slice(0, offset)) ? before + HIDDEN : all,
  );
  out = out.replace(SET, (all, before: string, name: string, gap: string) => (isSecret(name) ? `${before}${name}${gap}${HIDDEN}` : all));
  return hideNamed(out, NAMED, isSecret);
}
