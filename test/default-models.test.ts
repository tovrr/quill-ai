import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateImage } from "ai";
import { IMAGE_MODEL_ID } from "@/lib/chat/image-model";
import { resolveModelForMode, type ChatMode } from "@/lib/chat/model-selection";
import { IMAGE_MODEL_PRICES, UNPRICED_IMAGE_PRICE_USD, resolveTextPrice } from "@/lib/observability/model-prices";

// Models Google shut down, or answers with another model since 2026-12-01.
const RETIRED = ["gemini-2.5-flash", "gemini-2.5-pro", "imagen-4.0-fast-generate-001"];

function fakeGoogle() {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const provider = createGoogleGenerativeAI({
    apiKey: "test-key",
    fetch: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json({
        candidates: [
          { content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }] }, finishReason: "STOP" },
        ],
      });
    },
  });
  return { provider, calls };
}

afterEach(() => vi.unstubAllEnvs());

describe("default models", () => {
  it.each<ChatMode>(["fast", "thinking", "advanced"])("%s uses a current model that has its own price", async (mode) => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
    const { provider, modelId } = await resolveModelForMode(mode, true);
    expect(RETIRED).not.toContain(modelId);
    expect(resolveTextPrice(provider, modelId).source).toBe("table");
  });

  it("prices the image model, and never an unknown one below it", () => {
    expect(RETIRED).not.toContain(IMAGE_MODEL_ID);
    expect(IMAGE_MODEL_PRICES[`google:${IMAGE_MODEL_ID}`]).toBeGreaterThan(0);
    expect(UNPRICED_IMAGE_PRICE_USD).toBe(Math.max(...Object.values(IMAGE_MODEL_PRICES)));
  });

  it("sends the image request through the installed SDK", async () => {
    const { provider, calls } = fakeGoogle();
    const { image } = await generateImage({
      model: provider.image(IMAGE_MODEL_ID),
      prompt: "a red bicycle",
      aspectRatio: "1:1",
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
    });
    expect(image.mediaType).toBe("image/png");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain(`/models/${IMAGE_MODEL_ID}:generateContent`);
    expect(calls[0].body.generationConfig).toMatchObject({
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio: "1:1" },
      thinkingConfig: { thinkingLevel: "minimal" },
    });
  });

  it("the SDK refuses Imagen before any call", async () => {
    const { provider, calls } = fakeGoogle();
    await expect(generateImage({ model: provider.image("imagen-4.0-fast-generate-001"), prompt: "x", maxRetries: 0 })).rejects.toThrow(
      /no longer supported/,
    );
    expect(calls).toHaveLength(0);
  });
});
