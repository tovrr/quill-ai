import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A guest on /api/chat with the real access gates, policy runtime, registry and in-memory counter:
// the daily quota, and no run_code even with an agent and a server that allow code.

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  session: null as null | { user: { id: string; email: string } },
}));

const emptyStream = () => new ReadableStream({ start: (controller) => controller.close() });

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: false }) }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  countUserMessagesToday: async () => 0,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/analytics", () => ({
  trackChatEvent: vi.fn(),
  trackArtifactEvent: vi.fn(),
  trackFeatureUsage: vi.fn(),
  trackError: vi.fn(),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 50_000,
}));
vi.mock("@/lib/chat/cost-budgets", () => ({
  checkDollarBudget: async () => ({ allowed: true }),
  estimateRequestCostUsd: () => 0,
  budgetRefusalMessage: () => "",
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
  getDailyLimitForMode: () => 80,
}));
vi.mock("@/lib/execution/service", () => ({
  executeCode: vi.fn(),
  isExecutionAvailable: () => true,
  getExecutionBackend: () => "e2b",
}));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { POST } from "@/app/api/chat/route";
import { GUEST_NO_CODE_EXECUTION_NOTE } from "@/lib/execution/providers";
import { KILLERS } from "@/lib/ai/killers";

const codeAgent = KILLERS.find((killer) => killer.executionPolicy.permissions.sandboxExecution === "allow");

function send(ip: string, extra: Record<string, unknown> = {}) {
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({
        mode: "fast",
        messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Hello" }] }],
        ...extra,
      }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = null;
  for (const level of ["info", "log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: emptyStream }));
});
afterEach(() => vi.unstubAllEnvs());

describe("guest daily quota", () => {
  it("allows 10 messages a day by default, then asks to sign in", async () => {
    for (let i = 0; i < 10; i++) expect((await send("203.0.113.10")).status).toBe(200);
    const refused = await send("203.0.113.10");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      error: "Daily guest limit reached (10 messages/day). Sign in to keep chatting.",
    });
    expect(mocks.streamText).toHaveBeenCalledTimes(10);
    expect((await send("203.0.113.11")).status).toBe(200);
  });

  it("does not count a message refused for another reason", async () => {
    vi.stubEnv("GUEST_DAILY_MESSAGES", "1");
    expect((await send("203.0.113.12", { mode: "advanced" })).status).toBe(401);
    expect((await send("203.0.113.12")).status).toBe(200);
    expect((await send("203.0.113.12")).status).toBe(429);
  });

  it("lets no guest message through when the limit is 0", async () => {
    vi.stubEnv("GUEST_DAILY_MESSAGES", "0");
    expect((await send("203.0.113.15")).status).toBe(429);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("does not apply to a signed-in user", async () => {
    vi.stubEnv("GUEST_DAILY_MESSAGES", "0");
    mocks.session = { user: { id: "user-1", email: "u@example.test" } };
    expect((await send("203.0.113.13")).status).toBe(200);
  });
});

describe("run_code", () => {
  it("is offered to a signed-in user of an agent that runs code, never to a guest", async () => {
    expect(codeAgent).toBeDefined();
    const systemPrompt = () => mocks.streamText.mock.calls.at(-1)![0].system as string;
    const toolNames = () => Object.keys(mocks.streamText.mock.calls.at(-1)![0].tools);

    expect((await send("203.0.113.14", { killerId: codeAgent!.id })).status).toBe(200);
    expect(toolNames()).not.toContain("run_code");
    expect(systemPrompt()).toContain(GUEST_NO_CODE_EXECUTION_NOTE);
    expect(systemPrompt()).not.toContain("is registered and available");

    mocks.session = { user: { id: "user-1", email: "u@example.test" } };
    expect((await send("203.0.113.14", { killerId: codeAgent!.id })).status).toBe(200);
    expect(toolNames()).toContain("run_code");
    expect(systemPrompt()).toContain("is registered and available");
    expect(systemPrompt()).not.toContain(GUEST_NO_CODE_EXECUTION_NOTE);
  });
});
