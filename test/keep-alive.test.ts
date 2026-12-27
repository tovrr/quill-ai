import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UIMessageChunk } from "ai";
import { answerStillComing, answerStopped, questionSent } from "@/lib/chat/answer-turn";
import { KEEP_ALIVE_CHUNK, withKeepAlive } from "@/lib/chat/keep-alive";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("withKeepAlive", () => {
  it("gives a sign of life while nothing comes, then the answer, and stops", async () => {
    let source!: ReadableStreamDefaultController<UIMessageChunk>;
    const reader = withKeepAlive(new ReadableStream({ start: (controller) => void (source = controller) }), 1_000).getReader();
    const first = reader.read();
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await first).value).toEqual(KEEP_ALIVE_CHUNK);
    source.enqueue({ type: "finish", finishReason: "stop" });
    expect((await reader.read()).value).toEqual({ type: "finish", finishReason: "stop" });
    source.close();
    expect((await reader.read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops when the reader leaves", async () => {
    const reader = withKeepAlive(new ReadableStream(), 1_000).getReader();
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is never part of the answer", () => {
    expect(KEEP_ALIVE_CHUNK.transient).toBe(true);
  });
});

describe("answerStillComing", () => {
  it("starts the wait again, only while an answer is waited for", () => {
    expect(answerStillComing(questionSent(1), 50).waitingSince).toBe(50);
    expect(answerStillComing(answerStopped(), 50)).toEqual(answerStopped());
  });
});
