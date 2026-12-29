import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";

const nextServer = vi.hoisted(() => ({ afterTasks: [] as Array<() => unknown>, inRequest: false }));

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    if (!nextServer.inRequest) throw new Error("`after` was called outside a request scope");
    nextServer.afterTasks.push(task);
  },
}));
import {
  ALERT_DEDUPE_MS,
  AlertDeliveryFailed,
  ALERT_MAX_PER_HOUR,
  ALERT_RETRY_DELAY_MS,
  buildServerErrorRecord,
  errorForLog,
  formatAlertText,
  normalizeRoute,
  redactErrorMessage,
  reportServerError,
  resetErrorAlertState,
  shouldSendAlert,
} from "@/lib/observability/error-reporting";
import { createApiRequestContext, logApiCompletion, reportStreamError } from "@/lib/observability/logging";
import { onRequestError } from "@/instrumentation";

const WEBHOOK = "https://hooks.example.com/alert";

beforeEach(() => {
  resetErrorAlertState();
  nextServer.afterTasks = [];
  nextServer.inRequest = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("redactErrorMessage", () => {
  it("removes e-mails, secrets, credentials, query strings and long tokens", () => {
    const msg = [
      "user jane.doe@example.com failed",
      "Bearer abc.def.ghi123",
      "key sk_live_ABCDEFGH12345678",
      "db postgres://admin:hunter2@db.neon.tech/app",
      "fetch https://api.example.com/v1/items?token=secret&x=1",
      "jwt eyJhbGciOiJIUzI1NiIsInR5cCI6.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6.SflKxwRJSMeKKF2QT4fwpMeJf36",
      "hash " + "a".repeat(40),
    ].join(" | ");
    const out = redactErrorMessage(msg);
    expect(out).not.toMatch(/jane\.doe|hunter2|sk_live_ABC|token=secret|SflKxw|aaaaaaaa/);
    expect(out).toContain("[email]");
    expect(out).toContain("Bearer [redacted]");
    expect(out).toContain("[secret]");
    expect(out).toContain("[credentials]@");
    expect(out).toContain("https://api.example.com/v1/items?[query]");
  });

  it("removes Google API keys and password or token pairs", () => {
    const key = "AIza" + "B".repeat(35);
    const out = redactErrorMessage(`gemini ${key} failed; password=hunter2&user=x; token: "abc def"; API_KEY=zzz`);
    expect(out).not.toMatch(/AIzaB|hunter2|abc def|zzz/);
    expect(out).toContain("password=[redacted]");
    expect(out).toContain("token: [redacted]");
    expect(out).toContain("API_KEY=[redacted]");
  });

  it("removes JSON-quoted secrets, Basic auth and gsk_ / github_pat_ tokens", () => {
    const body = '{"error":"bad","password": "hunter2", "access_token":"tok\\"en", "refresh_token": "r1"}';
    const out = redactErrorMessage(
      `upstream said ${body} Authorization: Basic dXNlcjpwYXNz gsk_${"a1".repeat(10)} github_pat_${"B2".repeat(12)}`,
    );
    expect(out).not.toMatch(/hunter2|tok\\"en|"r1"|dXNlcjpwYXNz|gsk_a1|github_pat_B2/);
    expect(out).toContain('"password": "[redacted]"');
    expect(out).toContain('"access_token":"[redacted]"');
    expect(out).toContain("Basic [redacted]");
  });

  it("drops the text quoted by AI SDK validation and JSON parse errors", () => {
    expect(
      redactErrorMessage('Invalid input for tool lookup: Type validation failed: Value: {"wrong":"secret note"}'),
    ).toBe("Invalid input for tool lookup: Type validation failed: Value: [redacted]");
    expect(redactErrorMessage('JSON parsing failed: Text: {"note":"secret".\nError message: x')).toBe(
      "JSON parsing failed: Text: [redacted]",
    );
  });

  it("stays fast on a huge unbroken message", () => {
    const inputs = [
      "a".repeat(100_000),
      "Failed to download https://example.com/" + "a".repeat(100_000),
      "x".repeat(50_000) + "@" + "y".repeat(50_000),
      "redis://" + ":".repeat(100_000),
    ];
    for (const input of inputs) {
      const started = performance.now();
      const out = redactErrorMessage(input);
      expect(performance.now() - started).toBeLessThan(200);
      expect(out.length).toBeLessThanOrEqual(300);
    }
  });

  it("removes camelCase JSON secrets, x-api-key, Cookie headers, npg_ keys and URL passwords", () => {
    const out = redactErrorMessage(
      [
        '{"accessToken":"at-123","x-api-key": "k-456","clientSecret":"cs-789"}',
        "x-api-key: hdr-321",
        "redis://:redispw@cache.internal:6379",
        "postgres://user:p@ss@db.internal/app",
        "npg_" + "Q".repeat(20),
        "Cookie: session=abc; theme=dark",
      ].join(" | "),
    );
    expect(out).not.toMatch(/at-123|k-456|cs-789|hdr-321|redispw|p@ss|ss@db|QQQQ|session=abc/);
    expect(out).toContain("redis://[credentials]@cache.internal:6379");
    expect(out).toContain("postgres://[credentials]@db.internal/app");
    expect(out).toContain("Cookie: [redacted]");
  });

  it("caps the length and strips control characters", () => {
    const out = redactErrorMessage("line1\nline2\u0000" + "x".repeat(1000));
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out).not.toMatch(/[\n\u0000]/);
  });
});

describe("database errors (blocking finding)", () => {
  const USER_TEXT = "my private chat message";
  const USER_ID = "user_42";

  it("drops the query and the params of a DrizzleQueryError, keeping only the cause code", () => {
    const cause = Object.assign(new Error("duplicate key value"), { code: "23505" });
    const err = new DrizzleQueryError(
      "insert into messages (user_id, content) values ($1, $2)",
      [USER_ID, USER_TEXT],
      cause,
    );
    const r = buildServerErrorRecord({ source: "api", route: "/api/chat", error: err });
    expect(r.name).toBe("DrizzleQueryError");
    expect(r.message).toBe("Failed query (cause: Error 23505)");
    expect(JSON.stringify(r)).not.toMatch(/private chat|user_42|insert into/);
  });

  it("drops them too when the route passes only error.message", () => {
    const err = new DrizzleQueryError("select * from chats where id = $1", [USER_ID, USER_TEXT]);
    const r = buildServerErrorRecord({ source: "api", route: "/api/chat", error: err.message });
    expect(r).toMatchObject({ name: "DrizzleQueryError", message: "Failed query (details removed)" });
    expect(JSON.stringify(r)).not.toMatch(/private chat|user_42/);
  });

  it("cuts any other message at params:", () => {
    expect(redactErrorMessage(`write failed params: ${USER_ID},${USER_TEXT}`)).toBe("write failed params: [redacted]");
  });

  it("keeps user text out of the webhook body", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const err = new DrizzleQueryError("insert into messages values ($1, $2)", [USER_ID, USER_TEXT]);
    await reportServerError({ source: "api", route: "/api/chat", error: err.message }, { sender, webhookUrl: WEBHOOK });
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0][1]).not.toMatch(/private chat|user_42/);
  });
});

describe("normalizeRoute", () => {
  it("keeps the path only", () => {
    expect(normalizeRoute("/api/chat?email=a@b.co#x")).toBe("/api/chat");
    expect(normalizeRoute("https://nirlo.app/agent?q=secret")).toBe("/agent");
    expect(normalizeRoute("")).toBe("/");
  });
});

describe("buildServerErrorRecord", () => {
  it("keeps name, digest and a redacted message, and no stack", () => {
    const err = Object.assign(new TypeError("boom for a@b.co id 12345"), { digest: "123456789" });
    const r = buildServerErrorRecord({ source: "request", route: "/agent?x=1", method: "get", error: err });
    expect(r).toMatchObject({
      event: "server.error",
      source: "request",
      route: "/agent",
      method: "GET",
      name: "TypeError",
      message: "boom for [email] id 12345",
      digest: "123456789",
    });
    expect(JSON.stringify(r)).not.toContain("at ");
    expect(r.fingerprint).toBe("request|/agent|TypeError|boom for [email] id #");
  });

  it("handles non-Error values", () => {
    expect(buildServerErrorRecord({ source: "api", route: "/x", error: "plain" }).message).toBe("plain");
    expect(buildServerErrorRecord({ source: "api", route: "/x", error: { a: 1 } }).name).toBe("UnknownError");
  });
});

describe("shouldSendAlert", () => {
  it("sends one alert per error every dedupe window", () => {
    const t = 1_000_000;
    expect(shouldSendAlert("a", t)).toBe(true);
    expect(shouldSendAlert("a", t + 1000)).toBe(false);
    expect(shouldSendAlert("b", t + 1000)).toBe(true);
    expect(shouldSendAlert("a", t + ALERT_DEDUPE_MS)).toBe(true);
  });

  it("stops after the hourly cap, then sends again an hour later", () => {
    const t = 5_000_000;
    for (let i = 0; i < ALERT_MAX_PER_HOUR; i++) expect(shouldSendAlert(`e${i}`, t + i)).toBe(true);
    expect(shouldSendAlert("one-more", t + 100)).toBe(false);
    expect(shouldSendAlert("one-more", t + 60 * 60 * 1000 + 100)).toBe(true);
  });
});

describe("reportServerError", () => {
  it("logs one structured line and sends nothing without a webhook", async () => {
    const sender = vi.fn();
    const r = await reportServerError(
      { source: "api", route: "/api/x", error: new Error("x") },
      { sender, webhookUrl: "" },
    );
    expect(sender).not.toHaveBeenCalled();
    const logged = JSON.parse((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(logged).toMatchObject({ event: "server.error", route: "/api/x", message: "x" });
    expect(r?.name).toBe("Error");
  });

  it("posts a short alert once, then deduplicates the same error", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const now = new Date("2026-12-16T10:00:00Z");
    const input = { source: "api" as const, route: "/api/chat", status: 500, error: new Error("db down") };
    await reportServerError(input, { sender, webhookUrl: WEBHOOK, now });
    await reportServerError(input, { sender, webhookUrl: WEBHOOK, now });
    expect(sender).toHaveBeenCalledTimes(1);
    const [url, body] = sender.mock.calls[0];
    expect(url).toBe(WEBHOOK);
    const parsed = JSON.parse(body);
    expect(parsed.text).toBe("Nirlo server error on /api/chat (500) — Error: db down");
    expect(parsed.content).toBe(parsed.text);
  });

  it("never throws when the webhook fails", async () => {
    const sender = vi.fn().mockRejectedValue(new Error("network"));
    await expect(
      reportServerError({ source: "api", route: "/a", error: new Error("e") }, { sender, webhookUrl: WEBHOOK }),
    ).resolves.not.toBeNull();
    expect(console.warn).toHaveBeenCalled();
  });

  it("refuses a private webhook address through the URL guard in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const r = await reportServerError(
      { source: "api", route: "/a", error: new Error("e") },
      { webhookUrl: "https://127.0.0.1/hook" },
    );
    expect(r).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    const warned = (console.warn as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(warned).toContainEqual(
      expect.objectContaining({ event: "server.error.alert_failed", reason: "OutboundUrlRefused" }),
    );
  });

  it("logs a webhook that answers 404 and retries the same error only after a delay", async () => {
    const sender = vi.fn().mockRejectedValueOnce(new AlertDeliveryFailed(404)).mockResolvedValue(undefined);
    const input = { source: "api" as const, route: "/a", error: new Error("e") };
    const t0 = new Date("2026-12-17T10:00:00Z");
    await reportServerError(input, { sender, webhookUrl: WEBHOOK, now: t0 });
    const warned = JSON.parse(String((console.warn as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(warned).toEqual({ event: "server.error.alert_failed", reason: "AlertDeliveryFailed", status: 404 });
    await reportServerError(input, { sender, webhookUrl: WEBHOOK, now: new Date(t0.getTime() + 1000) });
    expect(sender).toHaveBeenCalledTimes(1);
    await reportServerError(input, { sender, webhookUrl: WEBHOOK, now: new Date(t0.getTime() + ALERT_RETRY_DELAY_MS) });
    expect(sender).toHaveBeenCalledTimes(2);
  });

  it("does not hammer a failing webhook: 50 identical errors make one POST", async () => {
    const sender = vi.fn().mockRejectedValue(new AlertDeliveryFailed(500));
    const t0 = new Date("2026-12-17T11:00:00Z").getTime();
    for (let i = 0; i < 50; i++) {
      await reportServerError(
        { source: "api", route: "/a", error: new Error("same") },
        { sender, webhookUrl: WEBHOOK, now: new Date(t0 + i * 100) },
      );
    }
    expect(sender).toHaveBeenCalledTimes(1);
  });

  it("keeps the hourly slot used after a failure", async () => {
    const sender = vi.fn().mockRejectedValue(new AlertDeliveryFailed(500));
    const t0 = new Date("2026-12-17T12:00:00Z").getTime();
    for (let i = 0; i < ALERT_MAX_PER_HOUR + 5; i++) {
      await reportServerError(
        { source: "api", route: `/r${i}`, error: new Error("e") },
        { sender, webhookUrl: WEBHOOK, now: new Date(t0 + i) },
      );
    }
    expect(sender).toHaveBeenCalledTimes(ALERT_MAX_PER_HOUR);
  });

  it("treats a non-2xx answer from the real sender as a failure", async () => {
    // hooks.example.com resolves to a public address (DNS stub above), so the guard lets it through.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("gone", { status: 404 }));
    await reportServerError({ source: "api", route: "/b", error: new Error("e") }, { webhookUrl: WEBHOOK });
    const warned = (console.warn as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(warned).toContainEqual({ event: "server.error.alert_failed", reason: "AlertDeliveryFailed", status: 404 });
  });

  it("asks Discord not to ping anyone", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    await reportServerError(
      { source: "api", route: "/a", error: new Error("@everyone") },
      { sender, webhookUrl: WEBHOOK },
    );
    expect(JSON.parse(sender.mock.calls[0][1]).allowed_mentions).toEqual({ parse: [] });
  });
});

describe("formatAlertText", () => {
  it("names method, route, status, error and digest", () => {
    const r = buildServerErrorRecord({
      source: "request",
      route: "/agent",
      method: "POST",
      status: 500,
      error: Object.assign(new Error("bad"), { digest: "42" }),
    });
    expect(formatAlertText(r)).toBe("Nirlo server error on POST /agent (500) — Error: bad [digest 42]");
  });
});

describe("wiring", () => {
  it("onRequestError uses the route pattern, so ids do not create new errors", async () => {
    for (const id of ["abc", "def"]) {
      await onRequestError(
        new Error("render failed"),
        { path: `/chat/${id}`, method: "GET", headers: {} },
        { routerKind: "App Router", routePath: "/chat/[id]", routeType: "render", revalidateReason: undefined },
      );
    }
    const lines = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(lines.map((l) => l.route)).toEqual(["/chat/[id]", "/chat/[id]"]);
    expect(new Set(lines.map((l) => l.fingerprint)).size).toBe(1);
  });

  it("onRequestError reports the uncaught error with its route type", async () => {
    await onRequestError(
      new Error("render failed"),
      { path: "/pricing?ref=x", method: "GET", headers: { cookie: "session=secret" } },
      { routerKind: "App Router", routePath: "/pricing", routeType: "render", revalidateReason: undefined },
    );
    const line = String((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    const logged = JSON.parse(line);
    expect(logged).toMatchObject({ source: "request", route: "/pricing", method: "GET", routeType: "render" });
    expect(line).not.toContain("session=secret");
  });

  it("logApiCompletion hands the report to after() inside a request", async () => {
    nextServer.inRequest = true;
    const ctx = createApiRequestContext(new Request("https://nirlo.app/api/chat"), "/api/chat");
    logApiCompletion(ctx, { status: 503, error: "upstream down" });
    expect(nextServer.afterTasks).toHaveLength(1);
    expect(console.error).not.toHaveBeenCalled();
    await nextServer.afterTasks[0]();
    const logged = JSON.parse(String((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toMatchObject({ route: "/api/chat", status: 503 });
  });

  it("reportStreamError reports a failure raised while streaming", async () => {
    const ctx = createApiRequestContext(new Request("https://nirlo.app/api/chat"), "/api/chat");
    reportStreamError(ctx, new Error("model stream broke"));
    await Promise.resolve();
    const logged = JSON.parse(String((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toMatchObject({ source: "api", route: "/api/chat", status: 500, message: "model stream broke" });
  });

  it("logApiCompletion does not report an expected 5xx (readiness probe)", async () => {
    const ctx = createApiRequestContext(new Request("https://nirlo.app/api/health"), "/api/health");
    logApiCompletion(ctx, { status: 503, error: "health_degraded", expected: true });
    await Promise.resolve();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("logApiCompletion reports 5xx answers only", async () => {
    const ctx = createApiRequestContext(new Request("https://nirlo.app/api/chat"), "/api/chat");
    logApiCompletion(ctx, { status: 429, error: "rate limited" });
    logApiCompletion(ctx, { status: 200 });
    expect(console.error).not.toHaveBeenCalled();
    logApiCompletion(ctx, { status: 500, error: "provider failed" });
    await Promise.resolve();
    const logged = JSON.parse(String((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toMatchObject({ source: "api", route: "/api/chat", status: 500, message: "provider failed" });
  });

  it("logApiCompletion writes codes as they are, and redacts a message", async () => {
    const ctx = createApiRequestContext(new Request("https://nirlo.app/api/chat"), "/api/chat");
    const failed = new DrizzleQueryError("insert into message values ($1)", ["some text"], new Error("timeout"));
    logApiCompletion(ctx, { status: 500, error: failed.message });
    logApiCompletion(ctx, { status: 400, error: "no_messages" });
    const lines = (console.info as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));
    expect(lines.join()).not.toMatch(/some text|insert into/);
    expect(lines.map((line) => JSON.parse(line).error)).toEqual(["Failed query (details removed)", "no_messages"]);
  });
});

describe("errorForLog", () => {
  it("gives the name and the redacted message, on one line", () => {
    expect(errorForLog(new TypeError("no user for\njane@example.com"))).toBe("TypeError: no user for [email]");
    const cause = Object.assign(new Error("duplicate key: some text"), { code: "23505" });
    expect(errorForLog(new DrizzleQueryError("insert into message", ["some text"], cause))).toBe(
      "DrizzleQueryError: Failed query (cause: Error 23505)",
    );
    expect(errorForLog({ requestBody: "some text" })).toBe("UnknownError");
  });
});
