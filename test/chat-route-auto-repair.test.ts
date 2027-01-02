import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_REPAIR_MAX_USD, AUTO_RUN_REFUSED_TEXT } from "@/lib/builder/auto-run";

const mocks = vi.hoisted(() => ({
  build: vi.fn(),
  resolveModel: vi.fn(),
  checkedMode: vi.fn(),
  checkedSearch: vi.fn(),
  searchWeb: vi.fn(),
  hasPaidAccess: true,
}));

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-1", email: "u@example.test" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  spendToolApprovals: vi.fn(),
  getChatById: async () => ({ id: "chat-1", userId: "user-1" }),
  listChatImages: async () => [],
  getChatFiles: vi.fn(),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/chat/access-gates", () => ({
  evaluateChatAccess: async (input: { selectedMode: string; effectiveWebSearchRequested: boolean }) => {
    mocks.checkedMode(input.selectedMode);
    mocks.checkedSearch(input.effectiveWebSearchRequested);
    return { userTier: mocks.hasPaidAccess ? "pro" : "free", hasPaidAccess: mocks.hasPaidAccess };
  },
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 100_000,
}));
vi.mock("@/lib/chat/budget-reservations", () => ({
  BUILDER_CALLS: 4,
  reserveDollarBudget: async () => ({ allowed: true, reservation: null }),
  hasTrialBudgetFor: async () => true,
  releaseBudget: async () => {},
  estimateCallCostUsd: () => 0,
}));
vi.mock("@/lib/chat/model-selection", () => ({ resolveModelForMode: mocks.resolveModel }));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.build }));
vi.mock("@/lib/integrations/web-search", async (original) => ({
  ...(await original<typeof import("@/lib/integrations/web-search")>()),
  searchWeb: mocks.searchWeb,
}));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { POST } from "@/app/api/chat/route";

const FIX = "Fix this preview error:\nModule not found: uuid";

function send(texts: string[], extra: object = {}) {
  const messages = texts.map((text, i) => ({ id: `m${i}`, role: i % 2 ? "assistant" : "user", parts: [{ type: "text", text }] }));
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "chat-1", messages, mode: "advanced", builderSession: { lastArtifactType: "nextjs-bundle" }, ...extra }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasPaidAccess = true;
  for (const level of ["info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.searchWeb.mockResolvedValue([]);
  mocks.resolveModel.mockResolvedValue({ model: {}, modelId: "fake-model", provider: "google" });
  mocks.build.mockImplementation(() => new ReadableStream({ start: (controller) => controller.close() }));
});

describe("chat route: a repair no one asked for", () => {
  it("has a cost limit, never uses the largest model, and counts in the mode of the user", async () => {
    expect((await send(["a shop", "project", FIX], { autoRepair: true })).status).toBe(200);
    expect(mocks.checkedMode).toHaveBeenCalledWith("advanced");
    expect(mocks.resolveModel.mock.calls[0][0]).toBe("thinking");
    expect(mocks.build.mock.calls[0][0]).toMatchObject({ maxCostUsd: AUTO_REPAIR_MAX_USD, selectedMode: "thinking" });
  });

  it("keeps the fast model when it is the one chosen", async () => {
    await send(["a shop", "project", FIX], { autoRepair: true, mode: "fast" });
    expect(mocks.build.mock.calls[0][0].selectedMode).toBe("fast");
  });

  it("searches nothing when the Web search button is on, refused or not", async () => {
    await send(["a shop", "project", FIX], { autoRepair: true, webSearch: true });
    mocks.hasPaidAccess = false;
    expect((await send(["a shop", "project", FIX], { autoRepair: true, webSearch: true })).status).toBe(403);
    expect(mocks.checkedSearch.mock.calls).toEqual([[false], [false]]);
    expect(mocks.searchWeb).not.toHaveBeenCalled();
    mocks.hasPaidAccess = true;
    await send(["a shop", "project", FIX], { webSearch: true });
    expect(mocks.checkedSearch).toHaveBeenLastCalledWith(true);
    expect(mocks.searchWeb).toHaveBeenCalledTimes(1);
  });

  it("changes nothing for the button", async () => {
    expect((await send(["a shop", "project", FIX])).status).toBe(200);
    expect(mocks.build.mock.calls[0][0]).toMatchObject({ maxCostUsd: undefined, selectedMode: "advanced" });
  });

  it("refuses a free account, a third repair and any other message", async () => {
    const refused = async (texts: string[]) => {
      const response = await send(texts, { autoRepair: true });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: AUTO_RUN_REFUSED_TEXT });
    };
    await refused(["a shop", "project", FIX, "project", FIX, "project", FIX]);
    await refused(["Build a page for my bakery"]);
    mocks.hasPaidAccess = false;
    await refused(["a shop", "project", FIX]);
    expect(mocks.build).not.toHaveBeenCalled();
  });
});
