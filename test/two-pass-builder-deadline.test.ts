import { beforeEach, describe, expect, it, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

const mocks = vi.hoisted(() => ({ saveMessage: vi.fn(), createArtifactVersion: vi.fn(), recordModelUsage: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({ saveMessage: mocks.saveMessage, createArtifactVersion: mocks.createArtifactVersion }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/builder/metrics", () => ({ recordBuilderMetric: vi.fn() }));
vi.mock("@/lib/chat/budget-reservations", async (original) => ({ ...(await original<typeof import("@/lib/chat/budget-reservations")>()), releaseBudget: vi.fn() }));
vi.mock("@/lib/tools/validator", () => ({ validateGeneratedModule: vi.fn(async () => ({ success: true })) }));

import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { EXPECTED_OUTPUT_TOKENS } from "@/lib/chat/budget-reservations";
import { BUILD_FAILED_TEXT } from "@/lib/chat/failed-creation";
import { buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";

const page = (title: string) =>
  `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title, payload: { html: `<html><head><meta name="viewport"><style>h1{color:red}</style></head><body><h1>${title}</h1></body></html>` } } })}</quill-artifact>`;
const UNREADABLE = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"nextjs-bundle","payload":{"files":{"app/page.tsx":12}}}}</quill-artifact>';
const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** The real SDK with a scripted model: each call writes its text, then ends after `ms`. */
function build(calls: Array<{ text: string; ms: number }>, deadlineMs?: number, improveMs?: number) {
  let n = 0;
  const model = new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      const { text, ms } = calls[n++];
      const stream = simulateReadableStream({
        chunkDelayInMs: null,
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: text },
        ] as never[],
      });
      const end = new TransformStream({
        async flush(controller) {
          await new Promise<void>((resolve, reject) => {
            setTimeout(resolve, ms);
            abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
          });
          controller.enqueue({ type: "text-end", id: "t" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
        },
      });
      return { stream: stream.pipeThrough(end) as never };
    },
  });
  const stream = buildTwoPassBuilderStream({
    userInput: "Build a page",
    requestedBuilderTarget: "auto",
    model,
    modelId: "fake",
    provider: "google",
    modelMessages: [{ role: "user", content: "Build a page" }],
    systemPrompt: "system",
    qualityRetryThreshold: 0,
    shouldPersist: true,
    userId: "u",
    chatId: "c",
    selectedMode: "fast",
    ...(deadlineMs === undefined ? {} : { deadlineAt: Date.now() + deadlineMs }),
    ...(improveMs === undefined ? {} : { improveUntil: Date.now() + improveMs }),
  });
  return { stream, calls: () => n };
}

async function finish({ stream }: ReturnType<typeof build>) {
  const reader = stream.getReader();
  while (!(await reader.read()).done);
  return mocks.saveMessage.mock.calls[0]?.[0].content as string;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the builder answers before the platform stops the request", () => {
  it("improves the draft when there is time", async () => {
    const run = build([{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: page("Better"), ms: 1 }], 60_000);
    expect(await finish(run)).toContain("Better");
    expect(run.calls()).toBe(3);
  });

  it("gives the draft when another pass would not fit", async () => {
    const run = build([{ text: page("Draft"), ms: 50 }], 3_000);
    expect(await finish(run)).toContain("Draft");
    expect(run.calls()).toBe(1);
  });

  it("gives the draft when the rewrite is cut by the deadline, and counts the cut call", async () => {
    const cut = new AbortController();
    const never = new AbortController().signal;
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(never).mockReturnValueOnce(never).mockImplementationOnce(() => {
      setTimeout(() => cut.abort(), 20);
      return cut.signal;
    });
    const run = build([{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: page("Better"), ms: 60_000 }], 60_000);
    expect(await finish(run)).toContain("Draft");
    const { usage: counted } = mocks.recordModelUsage.mock.calls[0][0];
    // Draft and critic: 3 in and 5 out each. The cut rewrite: its prompt, and the output expected of a call.
    expect(counted.inputTokens).toBeGreaterThan(6 + page("Draft").length / 4);
    expect(counted.outputTokens).toBe(10 + EXPECTED_OUTPUT_TOKENS.fast);
  });

  it("stops improving a readable draft early, long before the deadline", async () => {
    const run = build([{ text: page("Draft"), ms: 50 }], 60_000, 3_000);
    expect(await finish(run)).toContain("Draft");
    expect(run.calls()).toBe(1);
  });

  it("still repairs an unreadable draft until the deadline", async () => {
    const run = build([{ text: UNREADABLE, ms: 50 }, { text: page("Repaired"), ms: 1 }], 60_000, 3_000);
    expect(await finish(run)).toContain("Repaired");
    expect(run.calls()).toBe(2);
  });

  it("says that the result was too long when the draft itself is cut", async () => {
    const run = build([{ text: page("Draft"), ms: 60_000 }], 100);
    expect(await finish(run)).toBe(BUILDER_INCOMPLETE_TEXT.length);
    expect(mocks.recordModelUsage).toHaveBeenCalledOnce();
    expect(mocks.recordModelUsage.mock.calls[0][0].usage.inputTokens).toBeGreaterThan(0);
  });
});

describe("a creation nobody can read", () => {
  it("keeps a readable draft", async () => {
    const run = build([{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: UNREADABLE, ms: 1 }]);
    expect(await finish(run)).toContain("Draft");
  });

  it("never fills the chat with code", async () => {
    const run = build([{ text: UNREADABLE, ms: 1 }, { text: "- better", ms: 1 }, { text: `${UNREADABLE} `.repeat(2), ms: 1 }, { text: UNREADABLE, ms: 1 }]);
    expect(await finish(run)).toBe(BUILD_FAILED_TEXT);
    expect(run.calls()).toBe(4);
  });
});
