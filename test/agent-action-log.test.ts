import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonSchema, tool, type ModelMessage, type ToolSet } from "ai";
import {
  actionLogToCsv,
  isSecretKey,
  databaseActionLogStore,
  maskArgs,
  recordApprovalAnswers,
  withActionLog,
  type ActionLogRow,
  type ActionLogStore,
  type ActionRowPatch,
  type NewActionRow,
} from "@/lib/agent/action-log";
import { buildAutopilotTools } from "@/lib/autopilot/tool-policy";
import { logAuditEvent } from "@/lib/data/audit-log";
import { buildToolsForRequest, type ToolSpec } from "@/lib/tools/registry";

type Event = { kind: "insert"; row: NewActionRow; id: string } | { kind: "update"; id: string; patch: ActionRowPatch } | { kind: "execute" };

function memoryStore(events: Event[]): ActionLogStore {
  let n = 0;
  return {
    insert: async (row) => {
      const id = `row-${++n}`;
      events.push({ kind: "insert", row, id });
      return id;
    },
    update: async (id, patch) => {
      events.push({ kind: "update", id, patch });
    },
  };
}

const inputSchema = jsonSchema<{ q: string }>({ type: "object", properties: { q: { type: "string" } }, required: ["q"] });

function fakeSpec(name: string, execute: (input: unknown) => Promise<unknown>, overrides: Partial<ToolSpec> = {}): ToolSpec {
  return {
    name,
    description: `Fake ${name}.`,
    inputSchema,
    risk: "network",
    requires: { auth: true, paid: false, codeExecution: false },
    approval: "none",
    build: () => tool({ description: `Fake ${name}.`, inputSchema, execute: async (input) => execute(input) }),
    ...overrides,
  };
}

type Callable = { execute: (input: unknown, options: unknown) => Promise<unknown> };
const call = (tools: ToolSet | undefined, name: string, input: unknown) =>
  (tools as Record<string, Callable>)[name].execute(input, { toolCallId: "t1", messages: [] });

let consoleSpy: { info: ReturnType<typeof vi.spyOn>; warn: ReturnType<typeof vi.spyOn>; error: ReturnType<typeof vi.spyOn>; log: ReturnType<typeof vi.spyOn> };

beforeEach(() => {
  consoleSpy = {
    info: vi.spyOn(console, "info").mockImplementation(() => {}),
    warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

function consoleText(): string {
  return Object.values(consoleSpy)
    .flatMap((spy) => spy.mock.calls.flat())
    .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
    .join("\n");
}

describe("chat tool calls", () => {
  it("writes a 'requested' row before the tool runs, then marks it executed with its duration", async () => {
    const events: Event[] = [];
    const execute = vi.fn(async () => {
      events.push({ kind: "execute" });
      return { ok: true };
    });
    const tools = buildToolsForRequest(
      { userId: "user-1", canRunCode: false, tier: "free", actionLog: { source: "chat", chatId: "chat-1", requestId: "req-1", store: memoryStore(events) } },
      [fakeSpec("fake_search", execute)],
    );

    const result = await call(tools, "fake_search", { q: "weather in Brussels" });

    expect(result).toEqual({ ok: true });
    expect(events.map((event) => event.kind)).toEqual(["insert", "execute", "update"]);
    const insert = events[0] as Extract<Event, { kind: "insert" }>;
    expect(insert.row).toMatchObject({
      userId: "user-1",
      source: "chat",
      chatId: "chat-1",
      requestId: "req-1",
      action: "fake_search",
      risk: "network",
      status: "requested",
      argsMasked: { q: "weather in Brussels" },
    });
    const update = events[2] as Extract<Event, { kind: "update" }>;
    expect(update.id).toBe(insert.id);
    expect(update.patch.status).toBe("executed");
    expect(update.patch.durationMs).toEqual(expect.any(Number));
  });

  it("leaves a 'failed' row with a masked error when the tool throws, and rethrows the error", async () => {
    const events: Event[] = [];
    const failing = vi.fn(async () => {
      throw new Error("upstream refused key sk_live_abcdefghijklmnop for ana@example.com");
    });
    const tools = buildToolsForRequest(
      { userId: "user-1", canRunCode: false, tier: "free", actionLog: { source: "chat", store: memoryStore(events) } },
      [fakeSpec("fake_search", failing)],
    );

    await expect(call(tools, "fake_search", { q: "x" })).rejects.toThrow("upstream refused");

    const update = events.find((event) => event.kind === "update") as Extract<Event, { kind: "update" }>;
    expect(update.patch.status).toBe("failed");
    expect(update.patch.error).not.toContain("sk_live_abcdefghijklmnop");
    expect(update.patch.error).not.toContain("ana@example.com");
    expect(update.patch.error).toContain("[email]");
  });

  it("still runs the tool when the log cannot be written, and prints no argument", async () => {
    const execute = vi.fn(async () => "done");
    const broken: ActionLogStore = {
      insert: async () => {
        throw new Error('insert failed params: "my private question"');
      },
      update: async () => {},
    };
    const tools = buildToolsForRequest(
      { userId: "user-1", canRunCode: false, tier: "free", actionLog: { source: "chat", store: broken } },
      [fakeSpec("fake_search", execute)],
    );

    await expect(call(tools, "fake_search", { q: "my private question" })).resolves.toBe("done");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(consoleText()).not.toContain("my private question");
  });

  it("logs nothing for a guest", async () => {
    const events: Event[] = [];
    const tools = buildToolsForRequest(
      { userId: "guest", canRunCode: false, tier: "free", actionLog: { source: "chat", store: memoryStore(events) } },
      [fakeSpec("fake_open", async () => 1, { requires: { auth: false, paid: false, codeExecution: false } })],
    );
    await call(tools, "fake_open", { q: "x" });
    expect(events).toEqual([]);
  });

  it("does not wrap the tools when no log is asked for", () => {
    const spec = fakeSpec("fake_search", async () => 1);
    const plain = buildToolsForRequest({ userId: "user-1", canRunCode: false, tier: "free" }, [spec]);
    expect(Object.keys(plain)).toEqual(["fake_search"]);
  });

  it("writes no chat text to the console for a successful call", async () => {
    const tools = buildToolsForRequest(
      { userId: "user-1", canRunCode: false, tier: "free", actionLog: { source: "chat", store: memoryStore([]) } },
      [fakeSpec("fake_search", async () => ({ answer: "secret answer text" }))],
    );
    await call(tools, "fake_search", { q: "what my doctor said" });
    expect(consoleText()).not.toContain("what my doctor said");
    expect(consoleText()).not.toContain("secret answer text");
  });
});

describe("Autopilot tool calls", () => {
  const events: Event[] = [];
  beforeEach(() => {
    events.length = 0;
    const store = memoryStore(events);
    vi.spyOn(databaseActionLogStore, "insert").mockImplementation(store.insert);
    vi.spyOn(databaseActionLogStore, "update").mockImplementation(store.update);
  });

  it("logs an executed call of an active run with its workflow", async () => {
    const execute = vi.fn(async () => ({ found: true }));
    const source = { registry: [fakeSpec("fake_read", execute, { risk: "read" })], allowlist: ["fake_read"] };
    const tools = buildAutopilotTools({ userId: "owner-1", tier: "free", workflowId: "wf-1" }, { observe: false, calls: [] }, source);

    await call(tools, "fake_read", { q: "a" });

    const insert = events.find((event) => event.kind === "insert") as Extract<Event, { kind: "insert" }>;
    expect(insert.row).toMatchObject({ source: "autopilot", workflowId: "wf-1", action: "fake_read", risk: "read", status: "requested" });
    expect(events.find((event) => event.kind === "update")).toMatchObject({ patch: { status: "executed" } });
  });

  it("logs a failed call of an active run", async () => {
    const source = {
      registry: [fakeSpec("fake_read", async () => { throw new Error("boom"); })],
      allowlist: ["fake_read"],
    };
    const tools = buildAutopilotTools({ userId: "owner-1", tier: "free", workflowId: "wf-1" }, { observe: false, calls: [] }, source);
    await expect(call(tools, "fake_read", { q: "a" })).rejects.toThrow("boom");
    expect(events.find((event) => event.kind === "update")).toMatchObject({ patch: { status: "failed", error: "boom" } });
  });

  it("logs nothing in observe mode: no tool runs", async () => {
    const execute = vi.fn(async () => 1);
    const source = { registry: [fakeSpec("fake_read", execute)], allowlist: ["fake_read"] };
    const tools = buildAutopilotTools({ userId: "owner-1", tier: "free", workflowId: "wf-1" }, { observe: true, calls: [] }, source);
    await call(tools, "fake_read", { q: "a" });
    expect(execute).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe("approvals and audit events", () => {
  it("logs one approved or denied row per recorded answer, with the tool it was for", async () => {
    const events: Event[] = [];
    const messages: ModelMessage[] = [
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "c1", toolName: "send_email", input: {} },
          { type: "tool-approval-request", approvalId: "a1", toolCallId: "c1" },
          { type: "tool-call", toolCallId: "c2", toolName: "delete_file", input: {} },
          { type: "tool-approval-request", approvalId: "a2", toolCallId: "c2" },
        ],
      } as ModelMessage,
    ];
    await recordApprovalAnswers(
      { userId: "user-1", chatId: "chat-1", answers: [{ approvalId: "a1", approved: true }, { approvalId: "a2", approved: false }], messages },
      memoryStore(events),
    );
    const rows = events.filter((event) => event.kind === "insert").map((event) => (event as Extract<Event, { kind: "insert" }>).row);
    expect(rows.map((row) => [row.action, row.status])).toEqual([
      ["send_email", "approved"],
      ["delete_file", "denied"],
    ]);
  });

  it("logAuditEvent also writes an audit row, with masked metadata", async () => {
    const insert = vi.spyOn(databaseActionLogStore, "insert").mockResolvedValue("row-1");
    logAuditEvent({ action: "github.connection.created", userId: "user-1", metadata: { login: "ana@example.com", token: "ghp_abcdefghijklmnopqrstuvwx" } });
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    const row = insert.mock.calls[0][0];
    expect(row).toMatchObject({ source: "audit", action: "github.connection.created", status: "executed" });
    expect(JSON.stringify(row.argsMasked)).not.toContain("ana@example.com");
    expect(JSON.stringify(row.argsMasked)).not.toContain("ghp_abcdefghijklmnopqrstuvwx");
  });
});

describe("masking", () => {
  it("masks secrets, e-mail addresses and credentials, and keys that name a secret", () => {
    const masked = JSON.stringify(
      maskArgs({
        to: "Ana <ana@example.com>",
        apiKey: "anything-at-all",
        nested: { header: "Bearer abcdefghijklmnop", url: "https://x.test/cb?code=123&state=abc" },
        list: ["sk-proj_abcdefghijklmnopqrst", "postgres://user:pw@db.internal/x"],
      }),
    );
    expect(masked).not.toMatch(/ana@example\.com|anything-at-all|abcdefghijklmnop|code=123|user:pw/);
    expect(masked).toContain("[redacted]");
  });

  it("cuts long strings and long lists", () => {
    const masked = maskArgs({ code: "x".repeat(5000), items: Array.from({ length: 50 }, (_, i) => i) }) as {
      code: string;
      items: unknown[];
    };
    expect(masked.code.length).toBeLessThanOrEqual(300);
    expect(masked.items).toHaveLength(21);
  });
});

describe("CSV export", () => {
  it("quotes every cell and neutralises spreadsheet formulas", () => {
    const row: ActionLogRow = {
      id: "r1",
      userId: "user-1",
      source: "chat",
      chatId: "chat-1",
      workflowId: null,
      requestId: null,
      action: "web_search",
      risk: "network",
      status: "executed",
      argsMasked: { q: '=HYPERLINK("x")' },
      error: "=cmd|' /C calc'!A0",
      durationMs: 1200,
      costUsd: null,
      createdAt: new Date("2026-12-18T10:00:00Z"),
      updatedAt: new Date("2026-12-18T10:00:01Z"),
    };
    const csv = actionLogToCsv([row]);
    const [header, line] = csv.trim().split("\r\n");
    expect(header).toBe("createdAt,source,action,risk,status,durationMs,costUsd,chatId,workflowId,arguments,error");
    expect(line).toContain('"2026-12-18T10:00:00.000Z"');
    expect(line).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(line).toContain('"{""q"":""=HYPERLINK(\\""x\\"")""}"');
  });
});

describe("review follow-ups", () => {
  it("keeps values of keys that only contain a secret word (maxTokens, passage), redacts real secret keys", () => {
    expect(
      maskArgs({ maxTokens: 512, passage: "hello", authToken: "a", refresh_token: "b", "x-api-key": "c", dbPassword: "d" }),
    ).toEqual({
      maxTokens: 512,
      passage: "hello",
      authToken: "[redacted]",
      refresh_token: "[redacted]",
      "x-api-key": "[redacted]",
      dbPassword: "[redacted]",
    });
  });

  it("marks an object cut at 20 keys", () => {
    const big = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i]));
    const masked = maskArgs(big) as Record<string, unknown>;
    expect(Object.keys(masked)).toHaveLength(21);
    expect(masked["[truncated]"]).toBe("[+5 more]");
  });

  it("measures the tool's own time, not the log write", async () => {
    vi.useFakeTimers();
    try {
      const events: Event[] = [];
      const slowStore: ActionLogStore = {
        insert: async (row) => {
          await vi.advanceTimersByTimeAsync(5000);
          events.push({ kind: "insert", row, id: "row-1" });
          return "row-1";
        },
        update: async (id, patch) => {
          events.push({ kind: "update", id, patch });
        },
      };
      const tools = buildToolsForRequest(
        { userId: "user-1", canRunCode: false, tier: "free", actionLog: { source: "chat", store: slowStore } },
        [fakeSpec("fake_search", async () => "ok")],
      );
      await call(tools, "fake_search", { q: "x" });
      const update = events.find((event) => event.kind === "update") as Extract<Event, { kind: "update" }>;
      expect(update.patch.durationMs).toBeLessThan(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("secret keys (review round 2)", () => {
  const SECRET = [
    "pass",
    "passphrase",
    "password",
    "passwordConfirmation",
    "dbPassword",
    "secret",
    "secrets",
    "secretKey",
    "secret_key",
    "clientSecret",
    "token",
    "tokens",
    "authToken",
    "refresh_token",
    "access-token",
    "apiKey",
    "api_key",
    "x-api-key",
    "API_KEY",
    "privateKey",
    "accessKey",
    "Authorization",
    "cookies",
    "credentials",
    "privatekey",
    "accesskey",
    "accesstoken",
    "authtoken",
    "refreshtoken",
    "refreshtokens",
  ];
  const NOT_SECRET = ["maxTokens", "max_tokens", "inputTokens", "passage", "passenger", "tokenizer", "query", "q", "sortKey", "monkey", "keyword"];

  it.each(SECRET)("masks the value of %s", (key) => {
    expect(isSecretKey(key)).toBe(true);
    expect(maskArgs({ [key]: "plain value" })).toEqual({ [key]: "[redacted]" });
  });

  it.each(NOT_SECRET)("keeps the value of %s", (key) => {
    expect(isSecretKey(key)).toBe(false);
  });
});

describe("a command, as it is stored", () => {
  const stored = (command: string) => (maskArgs({ command }) as { command: string }).command;
  // Made-up values: none of them opens anything.
  const HEX = "0123456789abcdef".repeat(4);
  const LONG = "Abc123".repeat(5);

  it.each([
    [`my-agent --auth qak_${HEX}`],
    [`echo qak_${HEX} | pbcopy`],
    [`export NIRLO=qak_${HEX}`],
    [`echo prefix_${HEX}`],
    [`curl -H "Authorization: Bearer ${LONG}" https://acme.com`],
    [`tool login sk-${LONG}`],
    [`git clone https://ghp_${LONG}@github.com/a/b`],
    [`echo ghp_${LONG}`],
    ["aws configure set aws_access_key_id AKIA0123456789ABCDEF"],
    [`AWS_SECRET_ACCESS_KEY=${LONG} aws s3 ls`],
    [`cli --token ${LONG}`],
    [`cli --db-password '${LONG} x'`],
    [`curl -u ana:${LONG} https://acme.com`],
    [`curl -u "ana:${LONG} x" https://acme.com`],
    [`curl -su ana:${LONG} https://acme.com`],
    [`curl -u :${LONG} https://acme.com`],
    [`curl -uana:${LONG} https://acme.com`],
    [`curl --user=ana:${LONG} https://acme.com`],
    [`curl --proxy-user ana:${LONG} https://acme.com`],
    ["curl -u 1000:0123456789"],
  ])("keeps no secret of: %s", (command) => {
    expect(stored(command)).not.toMatch(/0123456789|Abc123/);
  });

  it.each([
    "git log --author ana",
    "git push -u origin main",
    "git push -u origin main:main",
    "docker run -u 1000:1000 alpine",
    "docker run --user 1000:1000",
    "date -u +%H:%M",
    "ls -lu src",
    "sudo -u postgres psql",
    "cli --user-agent a:b",
    "cli --max-tokens 100",
    "npm run build",
  ])(
    "leaves as it is: %s",
    (command) => expect(stored(command)).toBe(command),
  );
});
