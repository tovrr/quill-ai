import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import {
  appendIncompleteNotice,
  autopilotIncompleteText,
  BUILDER_INCOMPLETE_TEXT,
  CHAT_INCOMPLETE_TEXT,
  findIncompleteReason,
  incompleteReason,
  markInterrupted,
  withNoticePart,
} from "@/lib/agent/incomplete-answer";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { extractModelMessages } from "@/lib/chat/request-utils";
import { getMessageParts, sanitizeStoredMessage } from "@/lib/ai/assistant-message-utils";

beforeEach(() => vi.restoreAllMocks());

describe("incompleteReason", () => {
  it("is null only for a real stop", () => {
    expect(incompleteReason({ finishReason: "stop" })).toBeNull();
    expect(incompleteReason({ finishReason: "length" })).toBe("length");
    expect(incompleteReason({ finishReason: "content-filter" })).toBe("content-filter");
    for (const finishReason of ["error", "other", "interrupted", "a-new-reason", undefined]) {
      expect(incompleteReason({ finishReason })).toBe("error");
    }
  });

  it("tells a step limit from a tool approval that waits for the user", () => {
    const calls = { finishReason: "tool-calls", maxSteps: 5 };
    expect(incompleteReason({ ...calls, steps: 5 })).toBe("step-limit");
    expect(incompleteReason({ ...calls, steps: 5, awaitingApproval: true })).toBeNull();
    expect(incompleteReason({ ...calls, steps: 1, awaitingApproval: true })).toBeNull();
    expect(incompleteReason({ finishReason: "tool-calls" })).toBe("error");
  });
});

describe("the notice on a message", () => {
  const cut = (notice: string): UIMessage => ({ id: "a1", role: "assistant", parts: withNoticePart("Half an ans", notice).parts });
  const allNotices = [...Object.values(CHAT_INCOMPLETE_TEXT), ...Object.values(BUILDER_INCOMPLETE_TEXT)];

  it.each(allNotices)("survives storage and display cleaning: %s", (notice) => {
    const saved = sanitizeStoredMessage({ role: "assistant", ...withNoticePart("Half an ans", notice) });
    const parts = getMessageParts({ role: "assistant", parts: saved.parts as UIMessage["parts"] });
    expect(findIncompleteReason({ id: "a1", role: "assistant", parts })).not.toBeNull();
    expect(saved.content).toContain(notice);
  });

  const render = (message: UIMessage, latest: boolean) =>
    renderToStaticMarkup(
      createElement(RealMessageBubble, { message, ...(latest ? { onRegenerate: vi.fn(), onContinue: vi.fn() } : {}) }),
    );

  it("offers Continue and Try again after a length limit, Try again only after a filter or an error", () => {
    expect(render(cut(CHAT_INCOMPLETE_TEXT.length), true)).toMatch(/>Continue<[\s\S]*>Try again</);
    for (const notice of [CHAT_INCOMPLETE_TEXT["content-filter"], CHAT_INCOMPLETE_TEXT.error, BUILDER_INCOMPLETE_TEXT.length]) {
      const html = render(cut(notice), true);
      expect(html).toContain(">Try again<");
      expect(html).not.toContain(">Continue<");
    }
  });

  it("shows the notice without its buttons on an older message", () => {
    const html = render(cut(CHAT_INCOMPLETE_TEXT.length), false);
    expect(html).toContain("This answer is incomplete");
    expect(html).not.toContain(">Continue<");
    expect(html).not.toContain(">Try again<");
  });

  it("marks a message whose connection dropped, once, and no other message", () => {
    const partial: UIMessage = { id: "a1", role: "assistant", parts: [{ type: "text", text: "Half" }] };
    const other: UIMessage = { id: "a0", role: "assistant", parts: [{ type: "text", text: "Whole" }] };
    const once = markInterrupted([other, partial], "a1");
    expect(once[0]).toBe(other);
    expect(findIncompleteReason(once[1])).toBe("error");
    expect(markInterrupted(once, "a1")[1]).toBe(once[1]);
  });

  it("offers to continue an Autopilot run only when its text is in a chat", () => {
    expect(autopilotIncompleteText("length", true)).toContain('reply "continue"');
    expect(autopilotIncompleteText("length", false)).not.toContain("continue");
  });
});

describe("appendIncompleteNotice", () => {
  type Chunk = { type: string; [key: string]: unknown };
  const base: Chunk[] = [
    { type: "start" },
    { type: "start-step" },
    { type: "text-delta", id: "0", delta: "Hi" },
    { type: "finish-step" },
    { type: "finish", finishReason: "length" },
  ];
  async function pass(chunks: Chunk[], getNotice: Parameters<typeof appendIncompleteNotice>[1]) {
    const stream = new ReadableStream<Chunk>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const out: Chunk[] = [];
    for await (const chunk of appendIncompleteNotice(stream, getNotice) as unknown as AsyncIterable<Chunk>) out.push(chunk);
    return out;
  }

  it("puts the notice as a text part just before finish", async () => {
    const getNotice = vi.fn(() => "I stopped here.");
    const out = await pass(base, getNotice);
    expect(out.map((chunk) => chunk.type).slice(3)).toEqual([
      "finish-step",
      "start-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish-step",
      "finish",
    ]);
    expect(out[6]).toMatchObject({ delta: "I stopped here." });
    expect(getNotice).toHaveBeenCalledWith({ finishReason: "length", steps: 1, awaitingApproval: false });
  });

  it("puts it before an error, where the browser stops reading, and only once", async () => {
    const error = { type: "error", errorText: "An error occurred." };
    const out = await pass([...base.slice(0, 3), error, ...base.slice(3)], () => "Cut.");
    expect(out.filter((chunk) => chunk.delta === "Cut.")).toHaveLength(1);
    expect(out.findIndex((chunk) => chunk.delta === "Cut.")).toBeLessThan(out.indexOf(error));
  });

  it("leaves the stream untouched when there is no notice", async () => {
    expect(await pass(base, () => null)).toEqual(base);
  });
});

describe("the history sent to the model", () => {
  const user = (text: string) => ({ id: "u", role: "user", parts: [{ type: "text", text }] });
  const notices = [
    ...Object.values(CHAT_INCOMPLETE_TEXT),
    ...(["length", "content-filter", "error", "step-limit"] as const).map((reason) => autopilotIncompleteText(reason, true)),
  ];
  const seen = async (messages: unknown[]) =>
    (await extractModelMessages({ messages } as never)).map(({ role, content }) => ({
      role,
      text: typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("|"),
    }));

  it.each(notices)("keeps the cut text and drops the notice: %s", async (notice) => {
    const saved = withNoticePart("1. Goal\n2. Assign an ow", notice);
    const expected = [
      { role: "user", text: "Plan" },
      { role: "assistant", text: "1. Goal\n2. Assign an ow" },
      { role: "user", text: "Continue exactly where you stopped." },
    ];
    const next = user("Continue exactly where you stopped.");
    // Reloaded from the database, live from the stream, and as plain content.
    expect(await seen([user("Plan"), { id: "a", role: "assistant", ...saved }, next])).toEqual(expected);
    const live = [{ type: "step-start" }, saved.parts[0], { type: "step-start" }, saved.parts[1]];
    expect(await seen([user("Plan"), { id: "a", role: "assistant", parts: live }, next])).toEqual(expected);
    expect(await seen([user("Plan"), { role: "assistant", content: saved.content }, next])).toEqual(expected);
  });

  it("leaves out an answer that was only a notice", async () => {
    const only = withNoticePart("", BUILDER_INCOMPLETE_TEXT.length);
    expect(await seen([user("Build it"), { id: "a", role: "assistant", ...only }, user("Smaller")])).toEqual([
      { role: "user", text: "Build it" },
      { role: "user", text: "Smaller" },
    ]);
  });

  it("does not change what the user wrote", async () => {
    expect(await seen([user(CHAT_INCOMPLETE_TEXT.length)])).toEqual([{ role: "user", text: CHAT_INCOMPLETE_TEXT.length }]);
  });
});
