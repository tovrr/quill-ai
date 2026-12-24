#!/usr/bin/env node
/**
 * Quill AI CLI
 *
 * Usage:
 *   quill                          # interactive REPL
 *   quill "what is quantum computing"  # one-shot query
 *   quill --mode thinking "explain RLHF"
 *   quill --url https://... --key sk-... "hello"
 *
 * Config (in order of priority):
 *   CLI flags:       --url, --key, --mode
 *   Env vars:        NIRLO_URL, NIRLO_CLI_KEY, NIRLO_MODE, NIRLO_TIER
 *                    (the former QUILL_* names still work; NIRLO_* wins)
 *   Config file:     ~/.quillrc  (JSON: { "url": "...", "key": "...", "mode": "..." })
 */

import { createInterface } from "node:readline";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// ─── ANSI helpers ──────────────────────────────────────────────────────────────
const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
  gray: "\x1b[90m",
  quill: "\x1b[38;5;203m", // Quill red
};

const NO_COLOR = process.env.NO_COLOR !== undefined || !process.stdout.isTTY;

function paint(code, text) {
  return NO_COLOR ? text : `${code}${text}${c.reset}`;
}

// ─── Config loading ────────────────────────────────────────────────────────────
function loadRcFile() {
  const rcPath = join(homedir(), ".quillrc");
  if (!existsSync(rcPath)) return {};
  try {
    return JSON.parse(readFileSync(rcPath, "utf8"));
  } catch {
    return {};
  }
}

// NIRLO_<name> first, then the former QUILL_<name>. An empty value stays empty when nothing else is
// set: an empty URL must not turn into the default address and send the key there.
function envVar(name) {
  const current = process.env[`NIRLO_${name}`];
  return current || (process.env[`QUILL_${name}`] ?? current);
}

function parseArgs(argv) {
  const args = { flags: {}, positional: [] };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--url" || arg === "--key" || arg === "--mode" || arg === "--tier") {
      args.flags[arg.slice(2)] = argv[++i] ?? "";
    } else if (arg === "--help" || arg === "-h") {
      args.flags.help = true;
    } else if (arg === "--version" || arg === "-v") {
      args.flags.version = true;
    } else if (!arg.startsWith("-")) {
      args.positional.push(arg);
    }
    i++;
  }
  return args;
}

function printHelp() {
  console.log(`
${paint(c.quill + c.bold, "Quill AI CLI")} ${paint(c.gray, "— your AI agent in the terminal")}

${paint(c.bold, "Usage:")}
  quill                              interactive REPL session
  quill "your question"              one-shot query
  quill --mode thinking "question"   use a specific mode
  quill --tier <tier> "task"        quality tier: critical|quick|experimental

${paint(c.bold, "Flags:")}
  --url   <url>   API base URL  (default: https://nirlo.app)
  --key   <key>   CLI API key   (default: NIRLO_CLI_KEY env var or ~/.quillrc)
  --mode  <mode>  fast | thinking | advanced  (default: fast)
  --tier  <tier>  quality tier critical|quick|experimental (default: quick)
  --help          show this help
  --version       show version

${paint(c.bold, "Commands in REPL:")}
  .mode fast|thinking|advanced       change mode
  .tier critical|quick|experimental  change quality tier
  .clear                              clear conversation
  .help                               show help

${paint(c.bold, "Quality Tiers:")}
  critical - Production code (full checks)
  quick    - Development tasks (basic checks)  
  experimental - Exploratory work (minimal checks)

${paint(c.bold, "Config file:")}  ~/.quillrc
  ${paint(c.gray, '{ "url": "https://...", "key": "your-key", "mode": "fast", "tier": "quick" }')}

${paint(c.bold, "Environment variables:")}
  NIRLO_URL        API base URL
  NIRLO_CLI_KEY    CLI API key
  NIRLO_MODE       default mode
  NIRLO_TIER       default quality tier
  The former QUILL_* names still work.
`);
}

// ─── SSE parsing ──────────────────────────────────────────────────────────────
async function* parseSSE(readable) {
  const decoder = new TextDecoder();
  let buffer = "";

  for await (const chunk of readable) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const raw = line.slice(6).trim();
        if (!raw) continue;
        try {
          yield JSON.parse(raw);
        } catch {
          // non-JSON SSE line — skip
        }
      }
    }
  }
}

// ─── Core chat call ──────────────────────────────────────────────────────────
async function chat({ apiUrl, apiKey, messages, mode, tier, onDelta, onDone, onError }) {
  const url = `${apiUrl}/api/cli/chat`;

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ messages, mode, tier }),
    });
  } catch (e) {
    onError(`Network error: ${e.message}\nIs the server running at ${apiUrl}?`);
    return;
  }

  if (!res.ok) {
    let detail = "";
    try {
      const j = await res.json();
      detail = j.error ?? JSON.stringify(j);
    } catch {
      detail = await res.text().catch(() => "");
    }
    onError(`Server error ${res.status}: ${detail}`);
    return;
  }

  let fullText = "";
  for await (const event of parseSSE(res.body)) {
    if (event.type === "text") {
      fullText += event.delta;
      onDelta(event.delta);
    } else if (event.type === "done") {
      onDone(fullText, event.usage);
      return;
    } else if (event.type === "error") {
      onError(event.message, { incomplete: event.incomplete, partial: fullText });
      return;
    }
  }
  // Neither "done" nor "error": the connection closed early, so the answer is not whole.
  onError("Incomplete answer: the connection closed before the end. Ask again.", {
    incomplete: "error",
    partial: fullText,
  });
}

// ─── REPL ─────────────────────────────────────────────────────────────────────
async function runRepl(config) {
  const { apiUrl, apiKey, mode } = config;
  const history = [];

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 100,
  });

  const prompt = paint(c.quill + c.bold, "you") + paint(c.gray, " › ");

  console.log(
    paint(c.quill + c.bold, "Quill AI") +
      paint(c.gray, ` — ${mode} mode · ${apiUrl}`) +
      "\n" +
      paint(c.dim, 'Type your message and press Enter. "exit" or Ctrl+C to quit.\n'),
  );

  function ask() {
    rl.question(prompt, async (input) => {
      const text = input.trim();

      if (!text) {
        ask();
        return;
      }

      if (text === "exit" || text === "quit" || text === ".exit") {
        console.log(paint(c.gray, "\nBye!"));
        rl.close();
        process.exit(0);
      }

      if (text === ".clear") {
        history.length = 0;
        console.log(paint(c.gray, "Conversation cleared.\n"));
        ask();
        return;
      }

      if (text === ".mode fast" || text === ".mode thinking" || text === ".mode advanced") {
        config.mode = text.split(" ")[1];
        console.log(paint(c.gray, `Mode set to ${config.mode}.\n`));
        ask();
        return;
      }

      if (text === ".tier critical" || text === ".tier quick" || text === ".tier experimental") {
        config.tier = text.split(" ")[1];
        console.log(paint(c.gray, `Quality tier set to ${config.tier}.\n`));
        ask();
        return;
      }

      if (text === ".help") {
        console.log(`
${paint(c.bold, "Quill CLI Commands:")}
  .mode fast|thinking|advanced       Change AI mode
  .tier critical|quick|experimental   Change quality tier
  .clear                              Clear conversation
  .help                               Show this help
        `);
        ask();
        return;
      }

      history.push({ role: "user", content: text });

      process.stdout.write("\n" + paint(c.quill + c.bold, "quill") + paint(c.gray, " › "));

      let fullResponse = "";

      await chat({
        apiUrl,
        apiKey,
        messages: history,
        mode: config.mode,
        tier: config.tier,
        onDelta(delta) {
          process.stdout.write(delta);
          fullResponse += delta;
        },
        onDone(full) {
          process.stdout.write("\n\n");
          history.push({ role: "assistant", content: full });
          ask();
        },
        onError(msg, cut) {
          process.stdout.write("\n");
          if (cut?.incomplete === "length" && cut.partial.trim()) {
            // Keep the partial answer, so the model can go on from it.
            console.error(paint(c.yellow, `${msg} Or type "continue" to get the rest.\n`));
            history.push({ role: "assistant", content: cut.partial });
            ask();
            return;
          }
          console.error(paint(c.red, `Error: ${msg}\n`));
          // Remove the last user message since the turn failed
          history.pop();
          ask();
        },
      });
    });
  }

  rl.on("SIGINT", () => {
    console.log(paint(c.gray, "\nBye!"));
    process.exit(0);
  });

  ask();
}

// ─── One-shot ──────────────────────────────────────────────────────────────────
async function runOneShot(config, question) {
  const { apiUrl, apiKey, mode, tier } = config;

  await chat({
    apiUrl,
    apiKey,
    messages: [{ role: "user", content: question }],
    mode,
    tier,
    onDelta(delta) {
      process.stdout.write(delta);
    },
    onDone() {
      process.stdout.write("\n");
    },
    onError(msg, cut) {
      // The partial answer has no line end of its own.
      if (cut?.partial) process.stdout.write("\n");
      console.error(paint(c.red, `Error: ${msg}`));
      process.exit(1);
    },
  });
}

// ─── Entry point ───────────────────────────────────────────────────────────────
async function main() {
  const argv = process.argv.slice(2);
  const { flags, positional } = parseArgs(argv);

  if (flags.help) {
    printHelp();
    process.exit(0);
  }

  if (flags.version) {
    // Read version from own package.json at runtime
    try {
      const pkgPath = new URL("./package.json", import.meta.url);
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      console.log(pkg.version);
    } catch {
      console.log("1.0.0");
    }
    process.exit(0);
  }

  const rc = loadRcFile();

  const apiUrl = (flags.url ?? envVar("URL") ?? rc.url ?? "https://nirlo.app").replace(/\/$/, "");
  const apiKey = flags.key ?? envVar("CLI_KEY") ?? rc.key ?? "";
  const mode = flags.mode ?? envVar("MODE") ?? rc.mode ?? "fast";
  const tier = flags.tier ?? envVar("TIER") ?? rc.tier ?? "quick";

  if (!apiKey) {
    console.error(
      paint(c.red, "Error: No CLI key provided.\n") +
        paint(
          c.dim,
          'Set NIRLO_CLI_KEY env var, pass --key <key>, or add "key" to ~/.quillrc\n' +
            "The server must also have NIRLO_CLI_KEY (or QUILL_CLI_KEY) set to the same value.",
        ),
    );
    process.exit(1);
  }

  const config = { apiUrl, apiKey, mode, tier };

  const question = positional.join(" ").trim();
  if (question) {
    await runOneShot(config, question);
  } else {
    await runRepl(config);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
