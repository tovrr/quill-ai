import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateImage: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  getChatById: vi.fn(),
  countSavedImages: vi.fn(),
  getStoredFileBytes: vi.fn(),
  saveGeneratedImage: vi.fn(),
  checkRateLimit: vi.fn(),
  paid: false,
  imagesToday: 0,
}));

vi.mock("ai", () => ({ generateImage: mocks.generateImage }));
vi.mock("@ai-sdk/google", () => ({ google: { image: (modelId: string) => ({ modelId }) } }));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-1", email: "" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: async () => [{ count: mocks.imagesToday }] }) }) } }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: mocks.createChat,
  saveMessage: mocks.saveMessage,
  getChatById: mocks.getChatById,
  countSavedImages: mocks.countSavedImages,
  getStoredFileBytes: mocks.getStoredFileBytes,
  saveGeneratedImage: mocks.saveGeneratedImage,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: mocks.paid }) }));
vi.mock("@/lib/chat/budget-reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/budget-reservations")>()),
  reserveDollarBudget: async () => ({ allowed: true, reservation: null }),
}));

import { POST } from "@/app/api/generate-image/route";
import {
  IMAGE_FAILED_TEXT,
  IMAGE_NOT_KEPT_TEXT,
  IMAGE_NOT_SAVED_TEXT,
  IMAGE_TOO_LARGE_TEXT,
  MAX_GENERATED_IMAGE_BYTES,
} from "@/lib/chat/generated-images";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";

const send = (body: object) =>
  POST(new Request("http://localhost/api/generate-image", { method: "POST", body: JSON.stringify(body) }));

const SAVED = { url: "/api/files/img-1", text: "![a red bicycle](/api/files/img-1)" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.paid = false;
  mocks.imagesToday = 0;
  for (const level of ["info", "log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, limit: 2, remaining: 1, retryAfterSeconds: 0 });
  mocks.countSavedImages.mockResolvedValue(0);
  mocks.getStoredFileBytes.mockResolvedValue(0);
  mocks.saveMessage.mockResolvedValue({});
  mocks.saveGeneratedImage.mockResolvedValue(SAVED);
  mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64: "AAAA" }, usage: {} });
});

it.each([
  { unavailable: true, status: 503, error: LIMIT_UNAVAILABLE_MESSAGE },
  { unavailable: undefined, status: 429, error: "Too many image requests. Please retry shortly." },
])("refuses with $status when the count per minute refuses, unavailable: $unavailable", async ({ unavailable, status, error }) => {
  mocks.checkRateLimit.mockResolvedValue({ allowed: false, limit: 2, remaining: 0, retryAfterSeconds: 30, unavailable });
  const res = await send({ prompt: "a red bicycle", chatId: "chat-1" });
  expect(res.status).toBe(status);
  expect(res.headers.get("retry-after")).toBe("30");
  expect(await res.json()).toEqual({ error });
  expect(mocks.generateImage).not.toHaveBeenCalled();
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
    [false, 9, 200],
    [false, 10, 429],
    [true, 99, 200],
    [true, 100, 429],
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

describe("/api/generate-image: storage brake for the whole app", () => {
  afterEach(() => vi.unstubAllEnvs());

  const expectShownOnce = async (res: Response) => {
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "![a](data:image/png;base64,AAAA)",
      mediaType: "image/png",
      chatId: "chat-1",
      warning: "This image could not be saved. Download it now: it will be gone when you reload the page.",
    });
    expect(mocks.saveGeneratedImage).not.toHaveBeenCalled();
    expect(mocks.saveMessage).toHaveBeenLastCalledWith({ chatId: "chat-1", role: "assistant", content: IMAGE_NOT_KEPT_TEXT });
  };

  it("saves the image just under 500 MB", async () => {
    mocks.getStoredFileBytes.mockResolvedValue(499_999_999);
    expect(await (await send({ prompt: "a", chatId: "chat-1" })).json()).toMatchObject(SAVED);
  });

  it("shows the image once without saving it from 500 MB", async () => {
    mocks.getStoredFileBytes.mockResolvedValue(500_000_000);
    await expectShownOnce(await send({ prompt: "a", chatId: "chat-1" }));
  });

  it("follows MAX_STORED_IMAGE_BYTES, and ignores a value that is not a number", async () => {
    mocks.getStoredFileBytes.mockResolvedValue(1000);
    vi.stubEnv("MAX_STORED_IMAGE_BYTES", "abc");
    expect(await (await send({ prompt: "a", chatId: "chat-1" })).json()).toMatchObject(SAVED);
    mocks.saveGeneratedImage.mockClear();
    vi.stubEnv("MAX_STORED_IMAGE_BYTES", "1000");
    await expectShownOnce(await send({ prompt: "a", chatId: "chat-1" }));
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

  describe("with an image of more than 4 MB", () => {
    // Noise does not compress, so the PNG is about as large as its pixels.
    const bigPng = async () => {
      const png = await sharp(randomBytes(1300 * 1300 * 3), { raw: { width: 1300, height: 1300, channels: 3 } }).png().toBuffer();
      expect(png.length).toBeGreaterThan(4_500_000);
      return { image: { mediaType: "image/png", base64: png.toString("base64") }, usage: {} };
    };

    it("recompresses it, then saves it", async () => {
      mocks.generateImage.mockResolvedValue(await bigPng());
      expect((await send({ prompt: "a", chatId: "chat-1" })).status).toBe(200);
      const saved = mocks.saveGeneratedImage.mock.calls[0][0];
      expect(saved.mediaType).toBe("image/webp");
      expect(saved.base64.length).toBeLessThanOrEqual(MAX_GENERATED_IMAGE_BYTES);
    });

    it("still shows it once when it cannot be saved, within the response limit", async () => {
      mocks.generateImage.mockResolvedValue(await bigPng());
      mocks.getStoredFileBytes.mockResolvedValue(500_000_000);
      const res = await send({ prompt: "a", chatId: "chat-1" });
      const body = await res.text();
      expect(res.status).toBe(200);
      expect(body.length).toBeLessThan(4_500_000);
      const base64 = /^!\[a\]\(data:image\/webp;base64,([^)]+)\)$/.exec(JSON.parse(body).text)?.[1] ?? "";
      expect(await sharp(Buffer.from(base64, "base64")).metadata()).toMatchObject({ format: "webp", width: 1300 });
    });

    it("answers with a clear error, kept in the conversation, when it cannot be recompressed", async () => {
      const base64 = "A".repeat(MAX_GENERATED_IMAGE_BYTES + 4);
      mocks.generateImage.mockResolvedValue({ image: { mediaType: "image/png", base64 }, usage: {} });
      const res = await send({ prompt: "a", chatId: "chat-1" });
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: IMAGE_TOO_LARGE_TEXT });
      expect(mocks.saveMessage).toHaveBeenLastCalledWith({ chatId: "chat-1", role: "assistant", content: IMAGE_TOO_LARGE_TEXT });
    });
  });
});

describe("/api/generate-image once the images of the day are used", () => {
  it.each([false, true])("says to come back tomorrow and sells nothing (paid: %s)", async (paid) => {
    mocks.paid = paid;
    mocks.imagesToday = 1000;
    const res = await send({ prompt: "a" });
    expect(res.status).toBe(429);
    const { message } = await res.json();
    expect(message).toContain("Try again tomorrow.");
    expect(message).not.toMatch(/upgrade|\bPro\b/i);
    expect(mocks.generateImage).not.toHaveBeenCalled();
  });
});
