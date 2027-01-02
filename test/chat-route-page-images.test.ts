import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  saveMessage: vi.fn(),
  listChatImages: vi.fn(),
  canvasBuildIntent: true,
  userId: "user-1" as string | null,
}));

const emptyStream = () => new ReadableStream({ start: (controller) => controller.close() });

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => (mocks.userId ? { user: { id: mocks.userId, email: "u@example.test" } } : null) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: mocks.saveMessage,
  updateChatTitle: vi.fn(),
  spendToolApprovals: vi.fn(),
  getChatById: async () => ({ id: "chat-1", userId: "user-1" }),
  listChatImages: mocks.listChatImages,
  getChatFiles: vi.fn(),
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
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: async () => ({ userTier: "free" }) }));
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
  getContextTokenBudget: () => 100_000,
}));
vi.mock("@/lib/chat/budget-reservations", () => ({
  BUILDER_CALLS: 3,
  reserveDollarBudget: async () => ({ allowed: true, reservation: null }),
  hasTrialBudgetFor: async () => true,
  releaseBudget: async () => {},
  estimateCallCostUsd: () => 0,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.buildTwoPassBuilderStream }));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

const ADDRESS = "/api/files/00000002-1111-4111-8111-111111111111";

/** Sends one message with an image, on a fresh copy of the route (it reads its settings once). */
async function send() {
  vi.resetModules();
  const { POST } = await import("@/app/api/chat/route");
  const image = { type: "file", mediaType: "image/png", filename: "logo.png", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC" };
  const messages = [{ id: "u1", role: "user", parts: [image, { type: "text", text: "a page with my logo" }] }];
  const res = await POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "chat-1", messages, mode: "advanced" }),
    }),
  );
  expect(res.status).toBe(200);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canvasBuildIntent = true;
  mocks.userId = "user-1";
  for (const level of ["info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  // The attached image is in the database only once the message is saved.
  let saved: { id: string; filename: string }[] = [];
  mocks.saveMessage.mockImplementation(async () => {
    saved = [{ id: ADDRESS.split("/").pop()!, filename: "logo.png" }];
    return { id: "m1", unsavedFiles: null };
  });
  mocks.listChatImages.mockImplementation(async () => saved);
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: emptyStream }));
  mocks.buildTwoPassBuilderStream.mockImplementation(emptyStream);
});
afterEach(() => vi.unstubAllEnvs());

describe("chat route: images the builder can use", () => {
  it("lists them, the one just attached included, for the two-pass builder", async () => {
    await send();
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.listChatImages.mock.calls[0][0]).toBe("chat-1");
    expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).toContain(`- ${ADDRESS} ("logo.png")`);
  });

  it("lists them for a build in a single pass", async () => {
    vi.stubEnv("TWO_PASS_BUILDER_ENABLED", "false");
    await send();
    expect(mocks.buildTwoPassBuilderStream).not.toHaveBeenCalled();
    expect(mocks.streamText.mock.calls[0][0].system).toContain(`- ${ADDRESS} ("logo.png")`);
  });

  it("does not look for images outside a build", async () => {
    mocks.canvasBuildIntent = false;
    await send();
    expect(mocks.listChatImages).not.toHaveBeenCalled();
    expect(mocks.streamText.mock.calls[0][0].system).not.toContain("/api/files/");
  });

  it("does not look for images for a guest, whose conversation is not saved", async () => {
    mocks.userId = null;
    await send();
    expect(mocks.listChatImages).not.toHaveBeenCalled();
    expect(mocks.buildTwoPassBuilderStream.mock.calls[0][0].systemPrompt).not.toContain("/api/files/");
  });
});
