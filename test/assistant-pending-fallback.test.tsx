import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import {
  ASSISTANT_PENDING_TEXT,
  NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT,
  resolveAssistantFallbackText,
} from "@/lib/ai/assistant-message-utils";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";

describe("resolveAssistantFallbackText", () => {
  it("shows the pending text, not the failure, while the response is streaming", () => {
    expect(resolveAssistantFallbackText("", true)).toBe(ASSISTANT_PENDING_TEXT);
  });

  it("shows the failure only once the response has finished with nothing to show", () => {
    expect(resolveAssistantFallbackText("", false)).toBe(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
  });

  it("keeps real text in both cases", () => {
    expect(resolveAssistantFallbackText("Hello", true)).toBe("Hello");
    expect(resolveAssistantFallbackText("Hello", false)).toBe("Hello");
  });
});

describe("RealMessageBubble while the page builder works", () => {
  // What the client holds while the two-pass builder runs: the stream has started, no text yet.
  const pending = { id: "a1", role: "assistant", parts: [{ type: "step-start" }] } as unknown as UIMessage;

  it("does not say 'could not render' while streaming", () => {
    const html = renderToStaticMarkup(createElement(RealMessageBubble, { message: pending, isStreaming: true }));
    expect(html).toContain(ASSISTANT_PENDING_TEXT);
    expect(html).not.toContain(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
  });

  it("still says it when the finished message has nothing to show", () => {
    const html = renderToStaticMarkup(createElement(RealMessageBubble, { message: pending, isStreaming: false }));
    expect(html).toContain(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
  });
});

describe("canonicalizeAssistantForDisplay (the /agent page runs it on every message)", () => {
  const building = { id: "a2", role: "assistant", parts: [{ type: "step-start" }] } as unknown as UIMessage;

  it("leaves the streaming reply without text untouched, so the bubble shows the pending text", async () => {
    const { canonicalizeAssistantForDisplay } = await import("@/lib/ai/assistant-message-utils");
    const shown = canonicalizeAssistantForDisplay(building, { streaming: true });
    expect(JSON.stringify(shown)).not.toContain(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
    const html = renderToStaticMarkup(createElement(RealMessageBubble, { message: shown, isStreaming: true }));
    expect(html).toContain(ASSISTANT_PENDING_TEXT);
    expect(html).not.toContain(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
  });

  it("still gives a finished empty reply the failure text", async () => {
    const { canonicalizeAssistantForDisplay } = await import("@/lib/ai/assistant-message-utils");
    expect(JSON.stringify(canonicalizeAssistantForDisplay(building))).toContain(NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT);
  });

  it("keeps a streaming reply that already has text as it is", async () => {
    const { canonicalizeAssistantForDisplay } = await import("@/lib/ai/assistant-message-utils");
    const withText = { id: "a3", role: "assistant", parts: [{ type: "text", text: "Hello" }] } as unknown as UIMessage;
    expect(canonicalizeAssistantForDisplay(withText, { streaming: true }).parts).toEqual(withText.parts);
  });
});
