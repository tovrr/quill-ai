import { afterEach, expect, it, vi } from "vitest";
import { requestGeneratedImage } from "@/lib/chat/image-request";

const answer = (response: Response) => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

it("sends the conversation id and returns the text and the warning to show", async () => {
  const fetchMock = answer(Response.json({ text: "![a](/api/files/img-1)", url: "/api/files/img-1", warning: "careful" }));
  expect(await requestGeneratedImage({ prompt: "a", chatId: "chat-1" })).toEqual({
    text: "![a](/api/files/img-1)",
    warning: "careful",
  });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/generate-image");
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ prompt: "a", chatId: "chat-1" });
});

it("throws the server's text as is", async () => {
  answer(Response.json({ error: "Daily image limit reached" }, { status: 429 }));
  await expect(requestGeneratedImage({ prompt: "a", chatId: "c" })).rejects.toThrow(/^Daily image limit reached$/);
});

it("throws a readable text when the answer is not JSON", async () => {
  answer(new Response("FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE", { status: 500 }));
  await expect(requestGeneratedImage({ prompt: "a", chatId: "c" })).rejects.toThrow(/^Image generation failed. Please try again.$/);
});
