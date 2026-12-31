import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  checkRateLimit: vi.fn(),
  releaseRateLimit: vi.fn(),
  scheduleErrorReport: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  releaseRateLimit: mocks.releaseRateLimit,
}));
vi.mock("@/lib/observability/logging", async (original) => ({
  ...(await original<object>()),
  scheduleErrorReport: mocks.scheduleErrorReport,
}));

import { POST } from "@/app/api/feedback/route";
import { FeedbackForm, type FeedbackStep } from "@/components/feedback/FeedbackDialog";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FEEDBACK_KIND_LABELS, FEEDBACK_KINDS, FEEDBACK_MAX_CHARS, feedbackPage, sendFeedback } from "@/lib/feedback";
import { FR } from "@/lib/i18n/fr";

const user = { id: "u1", email: "test@example.com", emailVerified: true };
const content = { kind: "bug", message: "The <b>button</b> does nothing.", page: "/missions" };
const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "user-agent": "Test Browser 1" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const sentEmail = () => JSON.parse(mocks.fetch.mock.calls[0][1].body);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("EMAIL_FROM", "no-reply@nirlo.app");
  mocks.fetch.mockResolvedValue({ ok: true });
  mocks.getSession.mockResolvedValue({ user });
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /api/feedback", () => {
  it("emails the message to us only, with what the window lists, and the text as text", async () => {
    expect((await post({ ...content, to: "someone@example.com" })).status).toBe(201);
    const email = sentEmail();
    expect(email).toMatchObject({ to: ["support@nirlo.app"], reply_to: user.email, subject: "[Bug] Message d'un utilisateur de nirlo.app" });
    for (const detail of [content.message, user.email, user.id, "/missions", "Test Browser 1"]) expect(email.text).toContain(detail);
    expect(email.html).toContain("The &lt;b&gt;button&lt;/b&gt; does nothing.");
  });

  it("does not reply to an address that was not confirmed: it can be someone else's", async () => {
    mocks.getSession.mockResolvedValue({ user: { ...user, emailVerified: false } });
    await post(content);
    expect(sentEmail()).not.toHaveProperty("reply_to");
    expect(sentEmail().text).toContain("NON confirmée");
  });

  it("refuses a visitor without an account", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect((await post(content)).status).toBe(401);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["unknown kind", { ...content, kind: "spam" }],
    ["empty message", { ...content, message: "  " }],
    ["message too long", { ...content, message: "a".repeat(FEEDBACK_MAX_CHARS + 1) }],
    ["an address that holds more than the page", { ...content, page: "/missions/abc?token=x" }],
    ["not JSON", "{"],
  ])("refuses %s, without counting it", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["feedback:user:u1", {}, true, []],
    ["feedback:all", {}, true, ["feedback:user:u1"]],
    ["feedback:all", { unavailable: true }, false, ["feedback:user:u1"]],
  ])("sends nothing past the limit %s %o", async (key, more, limited, released) => {
    mocks.checkRateLimit.mockImplementation(async (input) => ({ allowed: input.key !== key, retryAfterSeconds: 60, ...more }));
    const response = await post(content);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ limited });
    expect(mocks.releaseRateLimit.mock.calls.map(([each]) => each)).toEqual(released);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("says so when the email is refused, gives the counts back, and logs nothing of the message", async () => {
    mocks.fetch.mockRejectedValue(new Error(content.message));
    expect((await post(content)).status).toBe(503);
    expect(mocks.releaseRateLimit).toHaveBeenCalledTimes(2);
    expect(String(mocks.scheduleErrorReport.mock.calls[0][0].error)).not.toContain("button");
  });
});

describe("the feedback window", () => {
  const form = (step: FeedbackStep, message = "") => (
    <FeedbackForm step={step} kind="bug" message={message} onKind={vi.fn()} onMessage={vi.fn()} onSend={vi.fn()} onClose={vi.fn()} />
  );
  const html = (step: FeedbackStep, message?: string) => renderToStaticMarkup(form(step, message));
  const sendButton = (text: string) => /<button[^>]*>Send<\/button>/.exec(text)?.[0] ?? "";

  it("offers the three kinds, in French too, and needs a message", () => {
    const french = renderToStaticMarkup(<LocaleProvider messages={FR}>{form("write")}</LocaleProvider>);
    for (const kind of FEEDBACK_KINDS) {
      expect(html("write")).toContain(FEEDBACK_KIND_LABELS[kind]);
      expect(french).toContain(FR[FEEDBACK_KIND_LABELS[kind]]);
    }
    expect(sendButton(html("write", "  "))).toContain("disabled=");
    expect(sendButton(html("write", "Hello"))).not.toContain("disabled=");
  });

  it("keeps the message after a failure, with another way to reach us", () => {
    for (const step of ["failed", "limited"] as const) {
      expect(html(step, "My text")).toContain("My text");
      expect(html(step, "My text")).toContain("support@nirlo.app");
    }
    expect(sendButton(html("failed", "My text"))).not.toContain("disabled=");
    expect(sendButton(html("limited", "My text"))).toContain("disabled=");
    expect(html("sent", "My text")).not.toContain("My text");
  });

  it("sends only the first part of the address", () => {
    expect(feedbackPage("/missions/7f3a-secret")).toBe("/missions");
    expect(feedbackPage("/agent")).toBe("/agent");
    expect(feedbackPage("")).toBe("/");
  });

  it.each([
    [{ ok: true, status: 201 }, "sent"],
    [{ ok: false, status: 503 }, "failed"],
    [{ ok: false, status: 429, json: async () => ({ limited: true }) }, "limited"],
    [{ ok: false, status: 429, json: async () => ({ limited: false }) }, "failed"],
  ])("tells what happened: %o", async (response, result) => {
    mocks.fetch.mockResolvedValue(response);
    expect(await sendFeedback("idea", "Hello", "/agent")).toBe(result);
  });
});
