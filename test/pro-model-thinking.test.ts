import { generateText, tool } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ChatMode } from "@/lib/chat/model-selection";

type SentBody = { cacheControl?: unknown; generationConfig?: Record<string, unknown>; tools?: unknown; contents: Array<{ parts: unknown[] }> };

/** Runs one call of a mode through the installed SDK and returns what would be sent to Google. */
async function sentFor(mode: ChatMode, override?: string, isSingleUse = false) {
  vi.resetModules();
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
  vi.stubEnv("ADVANCED_MODEL_OVERRIDE", override);
  const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { resolveModelForMode } = await import("@/lib/chat/model-selection");
  const resolved = await resolveModelForMode(mode, false);
  const { singleUsePromptOptions } = await import("@/lib/chat/prompt-cache");
  await generateText({
    ...(isSingleUse ? singleUsePromptOptions(resolved.provider, resolved.modelId) : {}),
    model: resolved.model,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Read this" },
          { type: "file", mediaType: "application/pdf", data: new Uint8Array([37, 80, 68, 70]) },
        ],
      },
    ],
    tools: { web_search: tool({ description: "Search", inputSchema: z.object({ query: z.string() }) }) },
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  return { modelId: resolved.modelId, url: String(url), body: JSON.parse(String(init?.body)) as SentBody };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Pro mode model", () => {
  it("asks Gemini 4 Hydrogen for medium thinking, with the tools and the attached file", async () => {
    const { modelId, url, body } = await sentFor("advanced");
    expect(modelId).toBe("gemini-4-hydrogen");
    expect(url).toContain("/models/gemini-4-hydrogen:");
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "medium" });
    expect(JSON.stringify(body.tools)).toContain("web_search");
    expect(JSON.stringify(body.contents)).toContain("application/pdf");
  });

  it("refuses the paid cache write only when asked, and keeps medium thinking", async () => {
    const { body } = await sentFor("advanced", undefined, true);
    expect(body.cacheControl).toEqual({ mode: "OFF" });
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "medium" });
    expect((await sentFor("advanced")).body.cacheControl).toBeUndefined();
    expect((await sentFor("advanced", "gemini-3.8-flash", true)).body.cacheControl).toBeUndefined();
  });

  it("can switch to Gemini Helium with one variable, at the same thinking level", async () => {
    const { modelId, body } = await sentFor("advanced", "gemini-helium");
    expect(modelId).toBe("gemini-helium");
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "medium" });
  });

  it("goes back to Gemini 3.8 Flash with one variable, and sends it no thinking setting", async () => {
    const { modelId, url, body } = await sentFor("advanced", "gemini-3.8-flash");
    expect(modelId).toBe("gemini-3.8-flash");
    expect(url).toContain("/models/gemini-3.8-flash:");
    expect(body.generationConfig?.thinkingConfig).toBeUndefined();
  });

  it.each<ChatMode>(["fast", "thinking"])("leaves the %s mode as it was", async (mode) => {
    const { modelId, body } = await sentFor(mode);
    expect(modelId).not.toBe("gemini-4-hydrogen");
    expect(body.generationConfig?.thinkingConfig).toBeUndefined();
  });
});
