import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_DEDUPE_MS,
  ALERT_MAX_PER_HOUR,
  buildServerErrorRecord,
  formatAlertText,
  normalizeRoute,
  redactErrorMessage,
  reportServerError,
  resetErrorAlertState,
  shouldSendAlert,
} from "@/lib/observability/error-reporting";
import { createApiRequestContext, logApiCompletion } from "@/lib/observability/logging";
import { onRequestError } from "@/instrumentation";

const WEBHOOK = "https://hooks.example.com/alert";

beforeEach(() => {
  resetErrorAlertState();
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

  it("caps the length and strips control characters", () => {
    const out = redactErrorMessage("line1\nline2\u0000" + "x".repeat(1000));
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out).not.toMatch(/[\n\u0000]/);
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
    const r = await reportServerError({ source: "api", route: "/api/x", error: new Error("x") }, { sender, webhookUrl: "" });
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

  it("refuses a private webhook address through the URL guard", async () => {
    const r = await reportServerError(
      { source: "api", route: "/a", error: new Error("e") },
      { webhookUrl: "http://127.0.0.1:9999/hook" },
    );
    expect(r).not.toBeNull();
    const warned = (console.warn as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(warned.some((w) => w.includes("server.error.alert_failed"))).toBe(true);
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
});
