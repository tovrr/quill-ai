import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatSearchesLeft,
  shouldOfferWebSearch,
  type WebSearchOfferInput,
  nextSearchOffer,
  searchOfferForChat,
  messagesBeforeRegenerate,
  regenerateTarget,
} from "@/lib/chat/web-search-offer";
import { WebSearchOfferCard } from "@/components/agent/WebSearchOfferCard";
import { checkRateLimit, peekRateLimit } from "@/lib/observability/rate-limit";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const RESEARCH = "Research the top 5 AI coding assistants in 2026 and compare them in a table.";
const free = (over: Partial<WebSearchOfferInput> = {}): WebSearchOfferInput => ({
  text: RESEARCH,
  signedIn: true,
  searchAvailable: true,
  paid: false,
  webSearchOn: false,
  buildRequest: false,
  quota: { limit: 20, remaining: 3 },
  ...over,
});

describe("shouldOfferWebSearch", () => {
  it("asks a free account before a research message uses a search", () => {
    expect(shouldOfferWebSearch(free())).toBe(true);
  });

  it("asks when the count could not be read", () => {
    expect(shouldOfferWebSearch(free({ quota: null }))).toBe(true);
  });

  it.each<[string, Partial<WebSearchOfferInput>]>([
    ["a paid account (searches directly)", { paid: true }],
    ["Web search already on", { webSearchOn: true }],
    ["no search left today", { quota: { limit: 20, remaining: 0 } }],
    ["a guest", { signedIn: false }],
    ["search not set up", { searchAvailable: false }],
    ["a build request", { buildRequest: true }],
    ["a message with files", { hasFiles: true }],
    ["a coding message", { text: "Write a function to search for duplicates" }],
  ])("does not ask for %s", (_label, over) => {
    expect(shouldOfferWebSearch(free(over))).toBe(false);
  });
});

describe("formatSearchesLeft", () => {
  it("counts what is left and says when nothing is", () => {
    expect(formatSearchesLeft({ limit: 20, remaining: 3 })).toBe("3 searches left today");
    expect(formatSearchesLeft({ limit: 20, remaining: 1 })).toBe("1 search left today");
    expect(formatSearchesLeft({ limit: 20, remaining: 0 })).toBe("No searches left today");
    expect(formatSearchesLeft(null)).toBeNull();
  });
});

describe("WebSearchOfferCard", () => {
  it("shows the question, the count and both choices", () => {
    const html = renderToStaticMarkup(
      createElement(WebSearchOfferCard, {
        question: RESEARCH,
        quota: { limit: 20, remaining: 3 },
        onSearch: () => {},
        onSkip: () => {},
      }),
    );
    expect(html).toContain("Search the web?");
    expect(html).toContain("3 searches left today");
    expect(html).toContain("Answer without searching");
    expect(html).toContain(">Search<");
    expect(html).toContain("Research the top 5");
  });
});

describe("TaskInput web search count", () => {
  const renderInput = async (quota: { limit: number; remaining: number } | null, canUpgrade = true) => {
    const { TaskInput } = await import("@/components/agent/TaskInput");
    return renderToStaticMarkup(
      createElement(TaskInput, {
        onSend: () => {},
        webSearchEnabled: false,
        onWebSearchToggle: () => {},
        showWebSearch: true,
        webSearchState: "available",
        webSearchQuota: quota,
        webSearchCanUpgrade: canUpgrade,
      } as never),
    );
  };

  it("shows the searches left next to the toggle", async () => {
    const html = await renderInput({ limit: 20, remaining: 7 });
    expect(html).toContain("7 searches left today");
  });

  it("at 0, says so with an upgrade link and locks the toggle", async () => {
    const html = await renderInput({ limit: 20, remaining: 0 });
    expect(html).toContain("No searches left today, back tomorrow.");
    expect(html).toContain('href="/pricing"');
    // The toggle is in the "+" menu, which is closed here.
    const { isWebSearchLocked } = await import("@/components/agent/TaskInput");
    expect(isWebSearchLocked({ state: "available", remaining: 0, enabled: false })).toBe(true);
    expect(isWebSearchLocked({ state: "available", remaining: 0, enabled: true })).toBe(false);
    expect(isWebSearchLocked({ state: "available", remaining: 1, enabled: false })).toBe(false);
  });

  it("shows no upgrade link to a paid account", async () => {
    const html = await renderInput({ limit: 100, remaining: 0 }, false);
    expect(html).not.toContain('href="/pricing"');
  });

  it("shows no count when it is unknown", async () => {
    const html = await renderInput(null);
    expect(html).not.toContain("left today");
  });
});

describe("peekRateLimit", () => {
  it("reads the counter without using it", async () => {
    const key = `test:peek:${Math.random()}`;
    expect(await peekRateLimit({ key, max: 5, windowMs: 60_000 })).toMatchObject({ remaining: 5, used: 0 });
    await checkRateLimit({ key, max: 5, windowMs: 60_000 });
    await checkRateLimit({ key, max: 5, windowMs: 60_000 });
    const usage = await peekRateLimit({ key, max: 5, windowMs: 60_000 });
    expect(usage).toMatchObject({ limit: 5, used: 2, remaining: 3 });
    expect(await peekRateLimit({ key, max: 5, windowMs: 60_000 })).toMatchObject({ remaining: 3 });
  });
});

describe("search offer card state", () => {
  const held = { text: "Top 5 AI code assistants in 2026", chatId: "chat-a" };

  it("holds a research message, tied to its chat", () => {
    expect(nextSearchOffer(null, { type: "hold", text: held.text, chatId: "chat-a" })).toEqual(held);
  });

  it("replaces the held message with a newer research message", () => {
    expect(nextSearchOffer(held, { type: "hold", text: "Latest AI news", chatId: "chat-a" })).toEqual({
      text: "Latest AI news",
      chatId: "chat-a",
    });
  });

  it("closes the card on any message sent, so no stale question stays up", () => {
    expect(nextSearchOffer(held, { type: "send" })).toBeNull();
  });

  it("closes the card once it is answered", () => {
    expect(nextSearchOffer(held, { type: "answer" })).toBeNull();
  });

  it("shows the card only in the chat it was held in", () => {
    expect(searchOfferForChat(held, "chat-a")).toEqual(held);
    expect(searchOfferForChat(held, "chat-b")).toBeNull();
    expect(searchOfferForChat(null, "chat-a")).toBeNull();
  });
});

describe("regenerate and the search card", () => {
  type Msg = { id: string; role: string; text?: string };
  const textOf = (m: Msg) => m.text;
  const history: Msg[] = [
    { id: "u1", role: "user", text: "Hello" },
    { id: "a1", role: "assistant", text: "Hi" },
    { id: "u2", role: "user", text: "  Top 5 AI code assistants in 2026 " },
    { id: "a2", role: "assistant", text: "Answer" },
  ];

  it("regenerates from the last user message, keeping the history before it", () => {
    expect(regenerateTarget(history, textOf)).toEqual({
      messageId: "u2",
      text: "Top 5 AI code assistants in 2026",
      keep: history.slice(0, 2),
    });
  });

  it("has nothing to regenerate without a user message with text", () => {
    expect(regenerateTarget([{ id: "a1", role: "assistant", text: "Hi" }], textOf)).toBeNull();
    expect(regenerateTarget([{ id: "u1", role: "user", text: "  " }], textOf)).toBeNull();
  });

  it("a held regenerate remembers which message it replaces", () => {
    const held = nextSearchOffer(null, {
      type: "hold",
      text: "Top 5 AI code assistants in 2026",
      chatId: "chat-a",
      regenerateFromMessageId: "u2",
    });
    expect(held).toEqual({ text: "Top 5 AI code assistants in 2026", chatId: "chat-a", regenerateFromMessageId: "u2" });
    // Typing something else closes the card: the history was never cut.
    expect(nextSearchOffer(held, { type: "send" })).toBeNull();
  });

  it("cuts the history only from the regenerated message, when the card is answered", () => {
    expect(messagesBeforeRegenerate(history, "u2")).toEqual(history.slice(0, 2));
    // The message is gone (chat changed meanwhile): nothing else is cut.
    expect(messagesBeforeRegenerate(history, "missing")).toBe(history);
  });
});
