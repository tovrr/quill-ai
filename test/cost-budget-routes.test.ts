import { beforeEach, describe, expect, it, vi } from "vitest";

const REASON = "Monthly usage limit reached. It resets on the 1st of next month (UTC).";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  buildTwoPassBuilderStream: vi.fn(),
  canvasBuildIntent: false,
  provider: "google",
  generateImage: vi.fn(),
  reserveDollarBudget: vi.fn(),
  giveBackGuestMessage: vi.fn(),
  hasTrialBudgetFor: vi.fn(),
  userTier: "free",
  releaseBudget: vi.fn(),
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
  saveMessage: vi.fn(async () => {}),
  updateChatTitle: vi.fn(),
  getChatById: vi.fn(async () => null),
  listChatImages: vi.fn(async () => []),
  countSavedImages: vi.fn(async () => 0),
  getStoredFileBytes: vi.fn(async () => 0),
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
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: false }) }));
vi.mock("@/lib/chat/guest-quota", () => ({ giveBackGuestMessage: mocks.giveBackGuestMessage }));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: async () => ({ userTier: mocks.userTier }) }));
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
  getContextTokenBudget: () => 32_000,
}));
vi.mock("@/lib/chat/budget-reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/budget-reservations")>()),
  reserveDollarBudget: mocks.reserveDollarBudget,
  hasTrialBudgetFor: mocks.hasTrialBudgetFor,
  releaseBudget: mocks.releaseBudget,
}));
vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async (mode: string) => ({ model: {}, modelId: `fake-${mode}`, provider: mocks.provider }),
}));
vi.mock("@/lib/chat/two-pass-builder", () => ({ buildTwoPassBuilderStream: mocks.buildTwoPassBuilderStream }));
vi.mock("@/lib/tools/registry", () => ({ buildToolsForRequest: () => ({}), selectToolSpecs: () => [], GUEST_USER_ID: "guest" }));

import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { getChatById, saveMessage } from "@/lib/data/db-helpers";
import { POST as chatPOST } from "@/app/api/chat/route";
import { POST as imagePOST } from "@/app/api/generate-image/route";

function chatRequest(mode = "fast") {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "chat-1", messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hello" }] }], mode }),
  });
}

function imageRequest() {
  return new Request("http://localhost/api/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "a red bicycle" }),
  });
}

const HELD = { key: "budget:user:user-1:held" };
const SITE_REASON = "Nirlo has reached its daily limit for all accounts. It starts again at midnight (UTC).";
const siteRefused = { allowed: false, reason: SITE_REASON, reservation: null, siteLimit: true };
const refused = { allowed: false, reason: REASON, reservation: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.wheres = [];
  mocks.canvasBuildIntent = false;
  mocks.provider = "google";
  mocks.buildTwoPassBuilderStream.mockImplementation(emptyStream);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.getSession.mockResolvedValue({ user: { id: "user-1", email: "" } });
  mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: HELD });
  mocks.hasTrialBudgetFor.mockResolvedValue(true);
  mocks.userTier = "free";
  mocks.streamText.mockImplementation(() => ({ toUIMessageStream: () => emptyStream() }));
  mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64: "AAAA" }, usage: {}, providerMetadata: {} });
});

describe("/api/chat: monthly spending limit", () => {
  it("answers 429 with the reason and the spend, and does not call the model", async () => {
    mocks.reserveDollarBudget.mockResolvedValue(refused);
    const res = await chatPOST(chatRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: REASON });
    expect(mocks.reserveDollarBudget).toHaveBeenCalledWith("user-1", "free", expect.any(Number), "fast");
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("calls the model when the budget allows it", async () => {
    const res = await chatPOST(chatRequest());
    expect(res.status).toBe(200);
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
    // The model call owns the reservation until its usage is saved.
    expect(mocks.releaseBudget).not.toHaveBeenCalledWith(HELD);
    await mocks.streamText.mock.calls[0][0].onFinish({ text: "hi", finishReason: "stop", steps: [{}], content: [] });
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-1", reservation: HELD }));
  });

  it("reserves the three calls of a page build, and hands the reservation to the builder", async () => {
    await chatPOST(chatRequest());
    mocks.canvasBuildIntent = true;
    expect((await chatPOST(chatRequest())).status).toBe(200);
    const [[, , answer], [, , build]] = mocks.reserveDollarBudget.mock.calls;
    expect(build).toBeCloseTo(answer * 3);
    expect(mocks.buildTwoPassBuilderStream).toHaveBeenCalledWith(expect.objectContaining({ reservation: HELD }));
    expect(mocks.releaseBudget).not.toHaveBeenCalledWith(HELD);
  });

  it("releases the reservation when the model stream fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await chatPOST(chatRequest());
    await mocks.streamText.mock.calls[0][0].onError({ error: new Error("provider down") });
    expect(mocks.releaseBudget).toHaveBeenCalledWith(HELD);
  });

  it("releases the reservation when a text-only answer fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.provider = "apex";
    mocks.streamText.mockImplementation(() => ({
      textStream: new ReadableStream({ start: (controller) => controller.error(new Error("provider down")) }),
    }));
    const body = await (await chatPOST(chatRequest())).text();
    expect(body).toContain('"type":"error"');
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
    expect(mocks.releaseBudget).toHaveBeenCalledWith(HELD);
  });

  it("releases the reservation when the request ends before the model call", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getChatById).mockResolvedValueOnce({ id: "chat-1", userId: "someone-else" } as never);
    expect((await chatPOST(chatRequest())).status).toBe(403);
    expect(mocks.releaseBudget).toHaveBeenLastCalledWith(HELD);

    mocks.releaseBudget.mockClear();
    vi.mocked(saveMessage).mockRejectedValueOnce(new Error("db down"));
    expect((await chatPOST(chatRequest())).status).toBe(500);
    expect(mocks.releaseBudget).toHaveBeenLastCalledWith(HELD);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("holds a guest to the daily budget of the site, and releases the reservation with the cost", async () => {
    mocks.getSession.mockResolvedValue(null);
    await chatPOST(chatRequest());
    expect(mocks.reserveDollarBudget).toHaveBeenCalledWith(null, "free", expect.any(Number), "fast");
    await mocks.streamText.mock.calls[0][0].onFinish({ text: "hi", finishReason: "stop", steps: [{}], content: [] });
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ userId: undefined, reservation: HELD }));

    mocks.streamText.mockClear();
    mocks.reserveDollarBudget.mockResolvedValue(siteRefused);
    const res = await chatPOST(chatRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: SITE_REASON });
    expect(mocks.streamText).not.toHaveBeenCalled();
    expect(mocks.giveBackGuestMessage).toHaveBeenCalledTimes(1);
  });
});

describe("/api/chat: a trial whose Pro budget is spent", () => {
  const oneChunk = () => new ReadableStream({ start: (c) => (c.enqueue({ type: "start" }), c.enqueue({ type: "finish" }), c.close()) });

  beforeEach(() => {
    mocks.userTier = "pro";
    mocks.streamText.mockImplementation(() => ({ toUIMessageStream: oneChunk }));
  });

  it("counts the open page that the answer may write again, in the trial check and in the reservation", async () => {
    const costs = async (html: string, lastArtifactType = "page") => {
      const page = `<quill-artifact>${JSON.stringify({ artifactVersion: 1, type: "page", title: "Shop", payload: { html } })}</quill-artifact>`;
      const message = (id: string, role: string, text: string) => ({ id, role, parts: [{ type: "text", text }] });
      const messages = [message("m1", "user", "Un site"), message("m2", "assistant", page), message("m3", "user", "Mon numéro est le 02 123 45 67")];
      const body = JSON.stringify({ id: "chat-1", messages, mode: "advanced", builderSession: { lastArtifactType } });
      const res = await chatPOST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
      expect(res.status).toBe(200);
      return [mocks.hasTrialBudgetFor.mock.calls.at(-1)![3], mocks.reserveDollarBudget.mock.calls.at(-1)![2]] as [number, number];
    };
    const page = `<p>${"x".repeat(9_000)}</p>`;
    const [trial, reserved] = await costs(page);
    const [trialWithout, reservedWithout] = await costs(page, "react-app");
    expect(trial).toBeGreaterThan(trialWithout);
    expect(reserved).toBeGreaterThan(reservedWithout);
  });

  it("answers in Fast mode, counts it there, and tells the page", async () => {
    mocks.hasTrialBudgetFor.mockResolvedValue(false);
    const res = await chatPOST(chatRequest("advanced"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("data-trial-pro-used");
    expect(mocks.hasTrialBudgetFor).toHaveBeenCalledWith("advanced", "user-1", "pro", expect.any(Number));
    expect(mocks.reserveDollarBudget).toHaveBeenCalledWith("user-1", "pro", expect.any(Number), "fast");
    await mocks.streamText.mock.calls[0][0].onFinish({ text: "hi", finishReason: "stop", steps: [{}], content: [] });
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ mode: "fast", model: "fake-fast" }));
  });

  it("builds in Fast mode too", async () => {
    mocks.hasTrialBudgetFor.mockResolvedValue(false);
    mocks.canvasBuildIntent = true;
    mocks.buildTwoPassBuilderStream.mockImplementation(oneChunk);
    expect(await (await chatPOST(chatRequest("advanced"))).text()).toContain("data-trial-pro-used");
    expect(mocks.buildTwoPassBuilderStream).toHaveBeenCalledWith(expect.objectContaining({ selectedMode: "fast", modelId: "fake-fast" }));
  });

  it("changes nothing while there is room", async () => {
    const res = await chatPOST(chatRequest("advanced"));
    expect(await res.text()).not.toContain("data-trial-pro-used");
    expect(mocks.reserveDollarBudget).toHaveBeenCalledWith("user-1", "pro", expect.any(Number), "advanced");
  });
});

describe("/api/generate-image: monthly spending limit", () => {
  it("answers 429 with the reason and the spend, and does not call the model", async () => {
    mocks.reserveDollarBudget.mockResolvedValue(refused);
    const res = await imagePOST(imageRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Monthly usage limit reached", message: REASON });
    expect(mocks.reserveDollarBudget).toHaveBeenCalledWith("user-1", "free", 0.0336);
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("says so when the limit of the whole site is the one reached", async () => {
    mocks.reserveDollarBudget.mockResolvedValue(siteRefused);
    const res = await imagePOST(imageRequest());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Daily limit reached", message: SITE_REASON });
    expect(mocks.generateImage).not.toHaveBeenCalled();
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
    expect(mocks.recordModelUsage).toHaveBeenCalledWith(expect.objectContaining({ feature: "image", budgetTier: "free", reservation: HELD }));
  });

  it("releases the reservation when the image fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.generateImage.mockRejectedValue(new Error("provider down"));
    expect((await imagePOST(imageRequest())).status).toBe(500);
    expect(mocks.releaseBudget).toHaveBeenCalledWith(HELD);
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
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
