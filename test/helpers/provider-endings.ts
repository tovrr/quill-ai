import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";

/**
 * The app's two providers with a scripted HTTP reply, so a test goes through the real mapping
 * of each provider's stop reason: Gemini's `finishReason`, and the Responses API that
 * `openrouter(model)` uses in src/lib/chat/model-selection.ts.
 */

export type Ending = "complete" | "length" | "content-filter" | "error" | "cut";
export type ProviderName = "google" | "openrouter";
export type Reply = { text: string; ending: Ending };

const GOOGLE_REASON = { complete: "STOP", length: "MAX_TOKENS", "content-filter": "SAFETY", error: "OTHER" } as const;
const OPENAI_REASON = { length: "max_output_tokens", "content-filter": "content_filter", error: "provider_error" } as const;

function googleBody({ text, ending }: Reply) {
  return {
    candidates: [
      {
        content: { role: "model", parts: [{ text }] },
        // "cut": the reply stops with no reason at all.
        ...(ending === "cut" ? {} : { finishReason: GOOGLE_REASON[ending] }),
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
  };
}

function openAiResponse({ text, ending }: Reply) {
  return {
    id: "resp-1",
    object: "response",
    created_at: 1,
    model: "fake/model",
    status: ending === "complete" ? "completed" : "incomplete",
    output: [
      {
        type: "message",
        id: "msg-1",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    incomplete_details: ending === "complete" || ending === "cut" ? null : { reason: OPENAI_REASON[ending] },
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  };
}

function openAiEvents(reply: Reply): object[] {
  const { id, created_at, model } = openAiResponse(reply);
  const item = { type: "message", id: "msg-1", role: "assistant" };
  const events: object[] = [
    { type: "response.created", response: { id, created_at, model } },
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", item_id: "msg-1", output_index: 0, content_index: 0, delta: reply.text },
  ];
  if (reply.ending === "cut") return events;
  events.push({ type: "response.output_item.done", output_index: 0, item });
  if (reply.ending === "error") {
    events.push({
      type: "response.failed",
      sequence_number: 9,
      response: { ...openAiResponse(reply), incomplete_details: null, error: { code: "server_error", message: "upstream down" } },
    });
  } else {
    events.push({
      type: reply.ending === "complete" ? "response.completed" : "response.incomplete",
      response: openAiResponse(reply),
    });
  }
  return events;
}

const sse = (events: object[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });

/** A real provider model that answers with `replies` in turn; the last one repeats. */
export function providerModel(provider: ProviderName, replies: Reply[]) {
  const calls: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = replies[Math.min(calls.length, replies.length - 1)];
    const url = String(input);
    calls.push(url);
    if (provider === "google") {
      return url.includes("streamGenerateContent") ? sse([googleBody(reply)]) : Response.json(googleBody(reply));
    }
    const streaming = JSON.parse(String(init?.body)).stream === true;
    return streaming ? sse(openAiEvents(reply)) : Response.json(openAiResponse(reply));
  };
  const model =
    provider === "google"
      ? createGoogle({ apiKey: "test", fetch: fetch as typeof globalThis.fetch })("gemini-2.5-flash")
      : createOpenAI({ apiKey: "test", baseURL: "https://openrouter.ai/api/v1", fetch: fetch as typeof globalThis.fetch })(
          "fake/model",
        );
  return { model, calls };
}

export const PROVIDERS: ProviderName[] = ["google", "openrouter"];

/** Each way an answer can be cut, with the reason the app must see. */
export const CUTS = [
  ["length", "length"],
  ["content-filter", "content-filter"],
  ["error", "error"],
  ["cut", "error"],
] as const;
