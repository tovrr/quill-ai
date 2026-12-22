import { beforeEach, describe, expect, it, vi } from "vitest";

const REASON = "Monthly usage limit reached. Upgrade to Pro for a higher limit, or wait until the 1st of next month (UTC).";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  generateImage: vi.fn(),
  checkDollarBudget: vi.fn(),
  recordModelUsage: vi.fn(),
  getSession: vi.fn(),
  wheres: [] as unknown[],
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
  generateImage: mocks.generateImage,
}));
vi.mock("@ai-sdk/google", () => ({ google: Object.assign(() => ({}), { image: (modelId: string) => ({ modelId }) }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async (clause: unknown) => {
          mocks.wheres.push(clause);
          return [{ count: 0 }];
        },
      }),
    }),
  },
}));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(async () => ({ id: "chat-1" })),
  saveMessage: vi.fn(),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  countSavedImages: vi.fn(async () => 0),
  getStoredImageBytes: vi.fn(async () => 0),
  saveGeneratedImage: vi.fn(async () => ({ url: "/api/files/img-1", text: "![a red bicycle](/api/files/img-1)" })),
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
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
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: false }) }));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: async () => ({ userTier: "free" }) }));
vi.mock("@/lib/chat/policy-runtime", () => ({
  evaluatePolicyRuntime: async () => ({
    killer: null,
    policyWarnings: [],
    effectiveWebSearchRequested: false,
    canvasBuildIntent: false,
    sandboxStatus: null,
    canRunCode: false,
  }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({
  checkTokenBudget: async () => ({ allowed: true }),
  getContextTokenBudget: () => 32_000,
}));
vi.mock("@/lib/chat/cost-budgets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/cost-budgets")>()),
  checkDollarBudget: mocks.checkDollarBudget,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: {}, modelId: "fake-model", provider: "google" }),
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: vi.fn() }));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { POST as chatPOST } from "@/app/api/chat/route";
import { POST as imagePOST } from "@/app/api/generate-image/route";

function chatRequest() {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "chat-1", messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hello" }] }], mode: "fast" }),
  });
}

function imageRequest() {
  return new Request("http://localhost/api/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "a red bicycle" }),
  });
}

const refused = { allowed: false, reason: REASON, spentUsd: 1, limitUsd: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.wheres = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.getSession.mockResolvedValue({ user: { id: "user-1", email: "" } });
  mocks.checkDollarBudget.mockResolvedValue({ allowed: true, spentUsd: 0, limitUsd: 1 });
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64: "AAAA" }, usage: {}, providerMetadata: {} });
});

describe("/api/chat: monthly spending limit", () => {
  it("answers 429 with the reason and the spend, and does not call the model", async () => {
    mocks.checkDollarBudget.mockResolvedValue(refused);
    const res = await chatPOST(chatRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: REASON });
    expect(mocks.checkDollarBudget).toHaveBeenCalledWith("user-1", "free", expect.any(Number));
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("calls the model when the budget allows it", async () => {
    const res = await chatPOST(chatRequest());
    expect(res.status).toBe(200);
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
  });

  it("does not check a budget for a guest", async () => {
    mocks.getSession.mockResolvedValue(null);
    await chatPOST(chatRequest());
    expect(mocks.checkDollarBudget).not.toHaveBeenCalled();
  });
});

describe("/api/generate-image: monthly spending limit", () => {
  it("answers 429 with the reason and the spend, and does not call the model", async () => {
    mocks.checkDollarBudget.mockResolvedValue(refused);
    const res = await imagePOST(imageRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Monthly usage limit reached", message: REASON });
    expect(mocks.checkDollarBudget).toHaveBeenCalledWith("user-1", "free", 0.0336);
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("generates the image and records it with the budget tier when the budget allows it", async () => {
    const res = await imagePOST(imageRequest());
    expect(res.status).toBe(200);
    expect(mocks.generateImage).toHaveBeenCalledTimes(1);
    // Minimal thinking is a cost control: thinking tokens are billed on top of the image.
    expect(mocks.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { modelId: "gemini-nano-banana-3" },
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
      }),
    );
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ feature: "image", budgetTier: "free" }));
  });
});

describe("/api/generate-image: daily image quota", () => {
  it("counts the user's images of the UTC day by the schema columns", async () => {
    await imagePOST(imageRequest());
    const { sql, params } = new PgDialect().sqlToQuery(mocks.wheres[0] as SQL);
    expect(sql).toContain('"model_usage_event"."userId"');
    expect(sql).toContain('"model_usage_event"."feature"');
    expect(sql).toContain('"model_usage_event"."createdAt"');
    expect(sql).not.toContain("user_id");
    expect(params).toEqual(expect.arrayContaining(["user-1", "image"]));
  });
});
