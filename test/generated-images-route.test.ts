import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateImage: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  getChatById: vi.fn(),
  countSavedImages: vi.fn(),
  saveGeneratedImage: vi.fn(),
  paid: false,
}));

vi.mock("ai", () => ({ generateImage: mocks.generateImage }));
vi.mock("@ai-sdk/google", () => ({ google: { image: (modelId: string) => ({ modelId }) } }));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-1", email: "" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: async () => [{ count: 0 }] }) }) } }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: mocks.createChat,
  saveMessage: mocks.saveMessage,
  getChatById: mocks.getChatById,
  countSavedImages: mocks.countSavedImages,
  saveGeneratedImage: mocks.saveGeneratedImage,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 2, remaining: 1, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: mocks.paid }) }));
vi.mock("@/lib/chat/cost-budgets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/cost-budgets")>()),
  checkDollarBudget: async () => ({ allowed: true }),
}));

import { POST } from "@/app/api/generate-image/route";
import {
  IMAGE_FAILED_TEXT,
  IMAGE_NOT_SAVED_TEXT,
  IMAGE_TOO_LARGE_TEXT,
  MAX_GENERATED_IMAGE_BYTES,
} from "@/lib/chat/generated-images";

const send = (body: object) =>
  POST(new Request("http://localhost/api/generate-image", { method: "POST", body: JSON.stringify(body) }));

const SAVED = { url: "/api/files/img-1", text: "![a red bicycle](/api/files/img-1)" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.paid = false;
  for (const level of ["info", "log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.countSavedImages.mockResolvedValue(0);
  mocks.saveMessage.mockResolvedValue({});
  mocks.saveGeneratedImage.mockResolvedValue(SAVED);
  mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64: "AAAA" }, usage: {} });
});

describe("/api/generate-image keeps the image with its conversation", () => {
  it("creates the conversation, saves the request then the image, and answers with a link", async () => {
    const res = await send({ prompt: "a red bicycle", chatId: "chat-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...SAVED, mediaType: "image/png", chatId: "chat-1" });
    expect(mocks.createChat).toHaveBeenCalledWith("user-1", "a red bicycle", "chat-1");
    expect(mocks.saveMessage).toHaveBeenCalledWith({
      id: expect.stringMatching(/^img-/),
      chatId: "chat-1",
      role: "user",
      content: "a red bicycle",
    });
    expect(mocks.saveMessage.mock.invocationCallOrder[0]).toBeLessThan(mocks.generateImage.mock.invocationCallOrder[0]);
    expect(mocks.saveGeneratedImage).toHaveBeenCalledWith({
      chatId: "chat-1",
      prompt: "a red bicycle",
      mediaType: "image/png",
      base64: "AAAA",
    });
  });

  it("adds to an existing conversation of the user without creating it again", async () => {
    mocks.getChatById.mockResolvedValue({ id: "chat-1", userId: "user-1" });
    expect((await send({ prompt: "a", chatId: "chat-1" })).status).toBe(200);
    expect(mocks.createChat).not.toHaveBeenCalled();
  });

  it("refuses another user's conversation before anything is generated or saved", async () => {
    mocks.getChatById.mockResolvedValue({ id: "chat-1", userId: "user-2" });
    expect((await send({ prompt: "a", chatId: "chat-1" })).status).toBe(403);
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.saveMessage).not.toHaveBeenCalled();
  });

  it.each(["", "a b", "../x", 12, null])("refuses the conversation id %j", async (chatId) => {
    expect((await send({ prompt: "a", chatId })).status).toBe(400);
    expect(mocks.generateImage).not.toHaveBeenCalled();
  });

  it("still works for a page that sends no conversation id", async () => {
    const res = await send({ prompt: "a" });
    expect(res.status).toBe(200);
    expect(mocks.createChat).toHaveBeenCalledWith("user-1", "a", expect.stringMatching(/^[0-9a-f-]{36}$/));
  });
});

describe("/api/generate-image: cap on saved images", () => {
  it.each([
    [false, 49, 200],
    [false, 50, 429],
    [true, 499, 200],
    [true, 500, 429],
  ])("paid %s with %i images saved answers %i", async (paid, saved, status) => {
    mocks.paid = paid;
    mocks.countSavedImages.mockResolvedValue(saved);
    const res = await send({ prompt: "a", chatId: "chat-1" });
    expect(res.status).toBe(status);
    expect(mocks.generateImage).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    if (status === 429) {
      expect((await res.json()).error).toBe(
        `You have reached your limit of ${saved} saved images. Delete a conversation that contains images to make room.`,
      );
    }
  });
});

describe("/api/generate-image: failures", () => {
  it("records the failure, so the conversation still opens after a reload", async () => {
    mocks.generateImage.mockRejectedValue(new Error("provider down"));
    const res = await send({ prompt: "a", chatId: "chat-1" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: IMAGE_FAILED_TEXT });
    expect(mocks.saveMessage).toHaveBeenLastCalledWith({ chatId: "chat-1", role: "assistant", content: IMAGE_FAILED_TEXT });
  });

  it("does not call the model when the request cannot be saved", async () => {
    mocks.createChat.mockRejectedValue(new Error("db down"));
    expect((await send({ prompt: "a", chatId: "chat-1" })).status).toBe(500);
    expect(mocks.generateImage).not.toHaveBeenCalled();
  });

  it("shows the image once, with a warning, when it cannot be saved", async () => {
    mocks.saveGeneratedImage.mockRejectedValue(new Error("db down"));
    const res = await send({ prompt: "a", chatId: "chat-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ text: "![a](data:image/png;base64,AAAA)", warning: IMAGE_NOT_SAVED_TEXT });
  });

  it.each([
    [MAX_GENERATED_IMAGE_BYTES, 200],
    [MAX_GENERATED_IMAGE_BYTES + 4, 502],
  ])("with %i base64 characters that cannot be saved, answers %i within the response limit", async (length, status) => {
    mocks.saveGeneratedImage.mockRejectedValue(new Error("not saved"));
    mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64: "A".repeat(length) }, usage: {} });
    const res = await send({ prompt: "a", chatId: "chat-1" });
    expect(res.status).toBe(status);
    const body = await res.text();
    expect(body.length).toBeLessThan(4_500_000);
    if (status === 502) {
      expect(JSON.parse(body)).toEqual({ error: IMAGE_TOO_LARGE_TEXT });
      expect(mocks.saveMessage).toHaveBeenLastCalledWith({ chatId: "chat-1", role: "assistant", content: IMAGE_TOO_LARGE_TEXT });
    }
  });
});
