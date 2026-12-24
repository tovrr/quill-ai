import { beforeEach, describe, expect, it, vi } from "vitest";

// The real access gates and canvas-intent.ts behind the route: only their data is fake.
const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  streamText: vi.fn(),
  resolveUserEntitlements: vi.fn(),
  countUserMessagesToday: vi.fn(),
  checkTokenBudget: vi.fn(),
  recordModelUsage: vi.fn(),
}));

const emptyStream = () => new ReadableStream({ start: (controller) => controller.close() });

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: mocks.generateText,
  streamText: mocks.streamText,
}));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-1", email: "user-1@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolveUserEntitlements }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  countUserMessagesToday: mocks.countUserMessagesToday,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/chat/budget-reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/budget-reservations")>()),
  reserveDollarBudget: async () => ({ allowed: true, reservation: { key: "k" } }),
  releaseBudget: vi.fn(async () => undefined),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: mocks.checkTokenBudget,
  getContextTokenBudget: () => 50_000,
}));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { POST } from "@/app/api/chat/route";

const send = (mode: string) =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Je veux le site de la mairie" }] }],
      }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NIRLO_CANVAS_INTENT_MODEL_ENABLED", "true");
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
  vi.stubEnv("FREE_DAILY_MESSAGES", "80");
  vi.stubEnv("THINK_DAILY_MESSAGES", "40");
  vi.stubEnv("PRO_DAILY_MESSAGES", "120");
  for (const method of ["info", "log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  mocks.generateText.mockResolvedValue({ text: "CHAT", usage: { inputTokens: 500, outputTokens: 1 } });
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: false });
  mocks.countUserMessagesToday.mockResolvedValue(3);
  mocks.checkTokenBudget.mockResolvedValue({ allowed: true });
  mocks.recordModelUsage.mockResolvedValue(undefined);
});

describe("chat route: a refused message is not sent to the small model", () => {
  it("asks the model for a message that can be answered, and follows it", async () => {
    expect((await send("auto")).status).toBe(200);
    expect(mocks.generateText).toHaveBeenCalledOnce();
    expect(mocks.streamText).toHaveBeenCalledOnce();
  });

  it.each(["fast", "auto"])("daily message limit reached, mode %s", async (mode) => {
    mocks.countUserMessagesToday.mockResolvedValue(80);
    expect((await send(mode)).status).toBe(429);
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("a paid mode on a free account", async () => {
    expect((await send("advanced")).status).toBe(402);
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("token limit reached", async () => {
    mocks.checkTokenBudget.mockResolvedValue({ allowed: false, reason: "Daily token limit reached" });
    expect((await send("fast")).status).toBe(429);
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("a paid account in auto mode is checked while one mode has room", async () => {
    mocks.resolveUserEntitlements.mockResolvedValue({ canUsePaidModes: true });
    mocks.countUserMessagesToday.mockResolvedValue(100);
    expect((await send("auto")).status).toBe(200);
    expect(mocks.generateText).toHaveBeenCalledOnce();

    mocks.countUserMessagesToday.mockResolvedValue(120);
    expect((await send("auto")).status).toBe(429);
    expect(mocks.generateText).toHaveBeenCalledOnce();
  });
});
