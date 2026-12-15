import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  evaluateChatAccess: vi.fn(),
  resolveModelForMode: vi.fn(),
  resolveUserEntitlements: vi.fn(),
  countUserMessagesToday: vi.fn(),
  session: null as null | { user: { id: string; email: string } },
  canvasBuildIntent: false,
}));

function emptyStream() {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  countUserMessagesToday: mocks.countUserMessagesToday,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/integrations/web-search", () => ({
  buildWebSearchContext: vi.fn(),
  searchWeb: vi.fn(),
  isWebSearchConfigured: () => false,
}));
vi.mock("@/lib/observability/analytics", () => ({
  trackChatEvent: vi.fn(),
  trackArtifactEvent: vi.fn(),
  trackFeatureUsage: vi.fn(),
  trackError: vi.fn(),
}));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: mocks.evaluateChatAccess }));
vi.mock("@/lib/chat/policy-runtime", () => ({
  evaluatePolicyRuntime: async () => ({
    killer: null,
    policyWarnings: [],
    effectiveWebSearchRequested: false,
    canvasBuildIntent: mocks.canvasBuildIntent,
    sandboxStatus: null,
    canRunCode: false,
  }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 50_000,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: mocks.resolveModelForMode,
  getDailyLimitForMode: (mode: string) => ({ fast: 80, thinking: 40, advanced: 120 })[mode] ?? 0,
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: vi.fn(() => emptyStream()) }));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { POST } from "@/app/api/chat/route";

function chatRequest(text: string, mode?: string) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text }] }],
      ...(mode ? { mode } : {}),
    }),
  });
}

function modeSentToAccess(): string {
  return mocks.evaluateChatAccess.mock.calls[0][0].selectedMode;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = null;
  mocks.canvasBuildIntent = false;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: false, userTier: "free" });
  mocks.resolveModelForMode.mockResolvedValue({ model: {}, modelId: "fake-model", provider: "google" });
});

describe("chat route: auto mode", () => {
  it("accepts mode auto and resolves it to fast for a guest, whatever the message", async () => {
    mocks.canvasBuildIntent = true;
    const res = await POST(chatRequest("Build me a landing page", "auto"));
    expect(res.status).toBe(200);
    expect(modeSentToAccess()).toBe("fast");
    expect(mocks.resolveModelForMode).toHaveBeenCalledWith("fast", false);
    expect(mocks.resolveUserEntitlements).not.toHaveBeenCalled();
  });

  it("resolves auto before the access gate for a paid account, and the model follows", async () => {
    mocks.session = { user: { id: "user-1", email: "user-1@example.test" } };
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });
    mocks.countUserMessagesToday.mockResolvedValue(1);
    mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: true, userTier: "pro" });

    const res = await POST(chatRequest("Compare Postgres and MySQL for analytics", "auto"));
    expect(res.status).toBe(200);
    expect(modeSentToAccess()).toBe("thinking");
    expect(mocks.resolveModelForMode).toHaveBeenCalledWith("thinking", false);
  });

  it("logs only the decision, never the message text", async () => {
    await POST(chatRequest("Why is my secret-word-xyz build slow?", "auto"));
    const logs = vi.mocked(console.info).mock.calls.filter((call) => call[0] === "[chat] auto mode");
    expect(logs).toHaveLength(1);
    expect(Object.keys(logs[0][1] as object).sort()).toEqual(["mode", "preferred", "reason", "requestId"]);
    expect(JSON.stringify(logs[0])).not.toContain("secret-word-xyz");
  });

  it("leaves an explicit mode untouched and makes no auto lookup", async () => {
    await POST(chatRequest("hi", "advanced"));
    expect(modeSentToAccess()).toBe("advanced");
    expect(mocks.resolveUserEntitlements).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: false, userTier: "free" });
    mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
    mocks.resolveModelForMode.mockResolvedValue({ model: {}, modelId: "fake-model", provider: "google" });
    await POST(chatRequest("hi"));
    expect(modeSentToAccess()).toBe("advanced");
  });

  it("ignores an image in an older message: only the last user message counts as attachments", async () => {
    mocks.session = { user: { id: "user-1", email: "user-1@example.test" } };
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });
    mocks.countUserMessagesToday.mockResolvedValue(1);
    mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: true, userTier: "pro" });

    const res = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "auto",
          messages: [
            {
              id: "u1",
              role: "user",
              parts: [
                { type: "file", mediaType: "image/png", url: "data:image/png;base64,iVBORw0KGgo=" },
                { type: "text", text: "What is in this picture?" },
              ],
            },
            { id: "a1", role: "assistant", parts: [{ type: "text", text: "A cat." }] },
            { id: "u2", role: "user", parts: [{ type: "text", text: "thanks" }] },
          ],
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(modeSentToAccess()).toBe("fast");
    const logs = vi.mocked(console.info).mock.calls.filter((call) => call[0] === "[chat] auto mode");
    expect(logs[0][1]).toMatchObject({ mode: "fast", preferred: "fast", reason: "simple" });
  });

  it("sends a paid account over the limit of the preferred mode to another allowed mode with room", async () => {
    mocks.session = { user: { id: "user-1", email: "user-1@example.test" } };
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });
    // fast is spent at 80 and thinking at 40; advanced still has room until 120
    mocks.countUserMessagesToday.mockResolvedValue(100);
    mocks.evaluateChatAccess.mockResolvedValue({ hasPaidAccess: true, userTier: "pro" });

    const res = await POST(chatRequest("hi", "auto"));
    expect(res.status).toBe(200);
    expect(modeSentToAccess()).toBe("advanced");
    expect(mocks.resolveModelForMode).toHaveBeenCalledWith("advanced", false);
    const logs = vi.mocked(console.info).mock.calls.filter((call) => call[0] === "[chat] auto mode");
    expect(logs[0][1]).toMatchObject({ mode: "advanced", preferred: "fast", reason: "quota_fallback" });
  });

  it("still rejects an unknown mode", async () => {
    const res = await POST(chatRequest("hi", "turbo"));
    expect(res.status).toBe(400);
    expect(mocks.evaluateChatAccess).not.toHaveBeenCalled();
  });
});
