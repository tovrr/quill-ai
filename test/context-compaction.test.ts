import { describe, expect, it, vi } from "vitest";
import type { ModelMessage } from "ai";
import {
  ATTACHMENT_TOKEN_ESTIMATE,
  SUMMARY_MAX_CHARS,
  SUMMARY_SNIPPET_CHARS,
  buildCompactionSummary,
  compactConversation,
  estimateMessageTokens,
  estimateMessagesTokens,
  splitIntoTurns,
  summarizeMessage,
} from "@/lib/chat/context-compaction";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/schema", () => ({ modelUsageEvents: {} }));

const user = (text: string): ModelMessage => ({ role: "user", content: text });
const assistant = (text: string): ModelMessage => ({ role: "assistant", content: text });

/** A conversation of `turns` user/assistant exchanges, each message `size` characters long. */
function conversation(turns: number, size = 400): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (let i = 0; i < turns; i += 1) {
    out.push(user(`question ${i} ` + "q".repeat(size)));
    out.push(assistant(`answer ${i} ` + "a".repeat(size)));
  }
  return out;
}

function firstUserText(messages: ModelMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  if (!first) return "";
  if (typeof first.content === "string") return first.content;
  const part = first.content[0];
  return part && part.type === "text" ? part.text : "";
}

describe("token estimate", () => {
  it("counts text at four characters a token plus a per-message overhead", () => {
    expect(estimateMessageTokens(user("x".repeat(400)))).toBe(104);
  });

  it("counts an image at a fixed cost whatever the size of its data", () => {
    const message: ModelMessage = {
      role: "user",
      content: [
        { type: "text", text: "" },
        { type: "image", image: "data:image/png;base64," + "A".repeat(500_000) },
      ],
    };
    expect(estimateMessageTokens(message)).toBe(4 + ATTACHMENT_TOKEN_ESTIMATE);
  });
});

describe("splitIntoTurns", () => {
  it("starts a turn at each user message and keeps tool messages in their turn", () => {
    const messages: ModelMessage[] = [
      user("one"),
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "c1", toolName: "run_code", input: { code: "1" } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "c1", toolName: "run_code", output: { type: "text", value: "1" } },
        ],
      },
      assistant("done"),
      user("two"),
    ];
    const turns = splitIntoTurns(messages);
    expect(turns.map((t) => t.length)).toEqual([4, 1]);
  });
});

describe("compactConversation", () => {
  it("returns the same array when the conversation is under budget", () => {
    const messages = conversation(3);
    const result = compactConversation(messages, { maxInputTokens: 100_000 });
    expect(result.messages).toBe(messages);
    expect(result.stats.compacted).toBe(false);
    expect(result.stats.estimatedTokensAfter).toBe(result.stats.estimatedTokensBefore);
  });

  it("does nothing when only the protected recent turns exist, even over budget", () => {
    const messages = conversation(2, 4_000);
    const result = compactConversation(messages, { maxInputTokens: 100 });
    expect(result.messages).toBe(messages);
    expect(result.stats.compacted).toBe(false);
  });

  it("summarises the oldest turns, keeps the recent ones verbatim and fits the budget", () => {
    const messages = conversation(30);
    const budget = 3_000;
    expect(estimateMessagesTokens(messages)).toBeGreaterThan(budget);

    const result = compactConversation(messages, { maxInputTokens: budget });
    expect(result.stats.compacted).toBe(true);
    expect(result.stats.estimatedTokensAfter).toBeLessThanOrEqual(budget);
    expect(result.stats.estimatedTokensAfter).toBeLessThan(result.stats.estimatedTokensBefore);

    // The last two turns are untouched.
    expect(result.messages.slice(-4)).toEqual(messages.slice(-4));
    // The summary sits in the first user message, and the roles still alternate.
    expect(result.messages[0].role).toBe("user");
    expect(firstUserText(result.messages)).toContain("<compacted-history");
    // The newest summarised exchange is in the summary.
    expect(firstUserText(result.messages)).toContain(`Assistant: answer ${result.stats.summarizedTurns - 1} `);
    for (let i = 1; i < result.messages.length; i += 1) {
      expect(result.messages[i].role).not.toBe(result.messages[i - 1].role);
    }
    expect(result.stats.summarizedMessages).toBe(result.stats.summarizedTurns * 2);
  });

  it("is deterministic and does not mutate its input", () => {
    const messages = conversation(20);
    const copy = structuredClone(messages);
    const a = compactConversation(messages, { maxInputTokens: 2_500 });
    const b = compactConversation(messages, { maxInputTokens: 2_500 });
    expect(a).toEqual(b);
    expect(messages).toEqual(copy);
  });

  it("always keeps leading system messages", () => {
    const messages: ModelMessage[] = [{ role: "system", content: "You are Quill." }, ...conversation(20)];
    const result = compactConversation(messages, { maxInputTokens: 2_500 });
    expect(result.stats.compacted).toBe(true);
    expect(result.messages[0]).toEqual({ role: "system", content: "You are Quill." });
    expect(result.messages[1].role).toBe("user");
  });

  it("never separates a tool call from its result", () => {
    const toolTurn: ModelMessage[] = [
      user("compute " + "q".repeat(400)),
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "c9", toolName: "run_code", input: { code: "2+2" } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "c9", toolName: "run_code", output: { type: "text", value: "4" } },
        ],
      },
      assistant("4"),
    ];
    const messages = [...conversation(10), ...toolTurn, ...conversation(2)];
    for (const budget of [1_200, 1_500, 1_800, 2_200, 3_000]) {
      const result = compactConversation(messages, { maxInputTokens: budget });
      const calls = result.messages.filter(
        (m) => Array.isArray(m.content) && m.content.some((p) => p.type === "tool-call"),
      ).length;
      const results = result.messages.filter((m) => m.role === "tool").length;
      expect(calls).toBe(results);
    }
  });

  it("keeps an attachment of the first kept message after the summary", () => {
    const withImage: ModelMessage = {
      role: "user",
      content: [
        { type: "text", text: "look" },
        { type: "image", image: "data:image/png;base64,AAAA" },
      ],
    };
    const messages = [...conversation(20), withImage, assistant("seen"), ...conversation(1)];
    const result = compactConversation(messages, { maxInputTokens: 2_000 });
    expect(result.stats.compacted).toBe(true);
    const first = result.messages[0];
    expect(Array.isArray(first.content)).toBe(true);
    if (Array.isArray(first.content)) {
      expect(first.content[0].type).toBe("text");
      expect(first.content.slice(1)).toEqual(withImage.content);
      // Providers join text parts with no separator: the summary part ends with a blank line.
      const head = first.content[0];
      expect(head.type === "text" && head.text.endsWith("</compacted-history>\n\n")).toBe(true);
    }
  });
});

describe("summary", () => {
  it("cuts each message to a fixed length", () => {
    const line = summarizeMessage(user("word ".repeat(500)));
    expect(line).not.toBeNull();
    expect(line!.length).toBeLessThanOrEqual("User: ".length + SUMMARY_SNIPPET_CHARS);
  });

  it("names tools and attachments without their content", () => {
    const line = summarizeMessage({
      role: "user",
      content: [
        { type: "text", text: "see" },
        { type: "file", data: "secret-bytes", mediaType: "application/pdf", filename: "spec.pdf" },
      ],
    });
    expect(line).toBe("User: see [file spec.pdf]");
    expect(line).not.toContain("secret-bytes");
  });

  it("stays within its size limit and says how many lines were omitted", () => {
    const summary = buildCompactionSummary(conversation(200));
    expect(summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(summary).toMatch(/\(\d+ earlier lines omitted\)/);
    expect(summary).toContain("answer 199");
  });
});

describe("context budgets", () => {
  it("gives every tier and mode a budget, larger for pro", async () => {
    const { CONTEXT_TOKEN_BUDGETS, getContextTokenBudget } = await import("@/lib/chat/token-budgets");
    for (const mode of ["fast", "thinking", "advanced"] as const) {
      expect(getContextTokenBudget("free", mode)).toBe(CONTEXT_TOKEN_BUDGETS.free[mode]);
      expect(getContextTokenBudget("pro", mode)).toBeGreaterThan(getContextTokenBudget("free", mode));
    }
  });
});
