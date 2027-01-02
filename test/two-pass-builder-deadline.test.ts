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
import { endlessOutputCheck } from "@/lib/chat/endless-output";
import { validateGeneratedModule } from "@/lib/tools/validator";
import { estimateTextCostUsd } from "@/lib/observability/model-prices";
import { buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";

const page = (title: string) =>
  `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title, payload: { html: `<html><head><meta name="viewport"><style>h1{color:red}</style></head><body><h1>${title}</h1></body></html>` } } })}</quill-artifact>`;
const UNREADABLE = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"nextjs-bundle","payload":{"files":{"app/page.tsx":12}}}}</quill-artifact>';
const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** The real SDK with a scripted model: each call writes its text, then ends after `ms`. */
function build(calls: Array<{ text: string; ms: number }>, deadlineMs?: number, improveMs?: number, maxCostUsd?: number, qualityRetryThreshold = 0, modelId = "fake") {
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
    modelId,
    provider: "google",
    modelMessages: [{ role: "user", content: "Build a page" }],
    systemPrompt: "system",
    qualityRetryThreshold,
    shouldPersist: true,
    userId: "u",
    chatId: "c",
    selectedMode: "fast",
    maxCostUsd,
    ...(deadlineMs === undefined ? {} : { deadlineAt: Date.now() + deadlineMs }),
    ...(improveMs === undefined ? {} : { improveUntil: Date.now() + improveMs }),
  });
  return { stream, model, calls: () => n };
}

async function finish({ stream }: ReturnType<typeof build>) {
  const reader = stream.getReader();
  while (!(await reader.read()).done);
  return mocks.saveMessage.mock.calls[0]?.[0].content as string;
}

/** Each step said to the page: "!" when the one before it gave nothing to use. */
async function stepsOf({ stream }: ReturnType<typeof build>) {
  const steps: string[] = [];
  for (const reader = stream.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) return steps;
    if (value.type !== "data-build-step") continue;
    const { pass, previousFailed } = value.data as { pass: string; previousFailed: boolean };
    steps.push(previousFailed ? `!${pass}` : pass);
  }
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

  it("does not pay Gemini 4 to cache a prompt that is sent once, and leaves the chat of the draft to the cache", async () => {
    const texts = [{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: page("Better"), ms: 1 }];
    const hydrogen = build(texts, 60_000, undefined, undefined, 0, "gemini-4-hydrogen");
    await finish(hydrogen);
    const off = { google: { cacheControl: { mode: "OFF" } } };
    expect(hydrogen.model.doStreamCalls.map((call) => call.providerOptions)).toEqual([undefined, off, off]);

    const flash = build(texts, 60_000, undefined, undefined, 0, "gemini-3.8-flash");
    await finish(flash);
    expect(flash.model.doStreamCalls.map((call) => call.providerOptions)).toEqual([undefined, undefined, undefined]);
  });

  it("says each step when its call starts, and nothing of it in the answer", async () => {
    const { stream } = build([{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: page("Better"), ms: 1 }], 60_000);
    const chunks = [];
    for (const reader = stream.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const steps = chunks.filter((chunk) => chunk.type === "data-build-step");
    expect(steps).toEqual(["draft", "critic", "rewrite"].map((pass) => ({ type: "data-build-step", data: { pass, previousFailed: false }, transient: true })));
    expect(chunks.findLastIndex((chunk) => chunk.type === "data-build-step")).toBeLessThan(chunks.findIndex((chunk) => chunk.type === "text-start"));
    expect(JSON.stringify(mocks.saveMessage.mock.calls)).not.toContain("build-step");
  });

  it("says what the draft really wrote, and saves nothing of it", async () => {
    const { stream } = build([{ text: page("Draft"), ms: 50 }], 3_000);
    const chunks = [];
    for (const reader = stream.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(chunks.filter((chunk) => chunk.type === "data-build-text")).toEqual([
      { type: "data-build-text", data: { title: "Draft", characters: page("Draft").length }, transient: true },
    ]);
    expect(JSON.stringify(mocks.saveMessage.mock.calls)).not.toContain("build-text");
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

  it("repairs the code of the draft when the rewrite is cut", async () => {
    const issues = [{ file: "a.js", kind: "syntax" as const, message: "TS1005" }];
    vi.mocked(validateGeneratedModule).mockResolvedValueOnce({ success: false, exitCode: 1, issues });
    const app = (code: string) =>
      `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", title: "App", payload: { files: { "a.js": code } } } })}</quill-artifact>`;
    const cut = new AbortController();
    const never = new AbortController().signal;
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(never).mockReturnValueOnce(never).mockImplementationOnce(() => {
      setTimeout(() => cut.abort(new DOMException("Too long", "TimeoutError")), 20);
      return cut.signal;
    }).mockReturnValue(never);
    const run = build([{ text: app("broken"), ms: 1 }, { text: "- better", ms: 1 }, { text: app("cut"), ms: 60_000 }, { text: app("repaired"), ms: 1 }], 60_000);
    expect(await finish(run)).toContain("repaired");
    expect(run.calls()).toBe(4);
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

describe("a step that gave nothing to use is not said to be done", () => {
  const good = { text: page("Good"), ms: 1 };
  const list = { text: "- better", ms: 1 };
  const unreadable = { text: UNREADABLE, ms: 1 };
  const app = (code: string) => ({
    text: `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", title: "App", payload: { files: { "a.js": code } } } })}</quill-artifact>`,
    ms: 1,
  });
  const never = () => new AbortController().signal;
  const soon = () => {
    const cut = new AbortController();
    setTimeout(() => cut.abort(new DOMException("Too long", "TimeoutError")), 20);
    return cut.signal;
  };
  const brokenCode = () =>
    vi.mocked(validateGeneratedModule).mockResolvedValueOnce({ success: false, exitCode: 1, issues: [{ file: "a.js", kind: "syntax", message: "TS1005" }] });

  it("a draft that is cut", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(soon);
    expect(await stepsOf(build([{ text: "<quill-artifact>", ms: 60_000 }, good], 270_000, 0))).toEqual(["draft", "!second-draft"]);
  });

  it("a draft, then a repair, that cannot be read", async () => {
    expect(await stepsOf(build([unreadable, unreadable, good], 60_000, 0))).toEqual(["draft", "!repair", "!restart"]);
  });

  it("a change whose project is lost", async () => {
    const change = { text: '<quill-changes>{"files":', ms: 1 };
    expect(await stepsOf(build([change, good], 60_000, 0))).toEqual(["draft", "!restart"]);
  });

  it("a rewrite that is cut", async () => {
    brokenCode();
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(never).mockImplementationOnce(never).mockImplementationOnce(soon);
    const run = build([app("draft"), list, { ...app("cut"), ms: 60_000 }, app("repaired")], 60_000);
    expect(await stepsOf(run)).toEqual(["draft", "critic", "rewrite", "!validation-repair"]);
  });

  it("a rewrite that cannot be read, when the draft can", async () => {
    expect(await stepsOf(build([good, list, unreadable, good], 60_000, undefined, undefined, 101))).toEqual(["draft", "critic", "rewrite", "!quality-retry"]);
  });

  it("a quality retry that cannot be read", async () => {
    brokenCode();
    const run = build([app("draft"), list, app("better"), unreadable, app("repaired")], 60_000, undefined, undefined, 101);
    expect(await stepsOf(run)).toEqual(["draft", "critic", "rewrite", "quality-retry", "!validation-repair"]);
  });

  it("a rewrite, then a quality retry, that fills a label with a made-up fact", async () => {
    const phone = (text: string) => app(`export default () => <p>Call ${text}</p>`);
    const rewrite = build([phone("[Phone number]"), list, phone("555 0100"), phone("[Phone number]")], 60_000, undefined, undefined, 101);
    expect(await stepsOf(rewrite)).toEqual(["draft", "critic", "rewrite", "!quality-retry"]);
    brokenCode();
    const retry = build([phone("[Phone number]"), list, phone("us: [Phone number]"), phone("555 0100"), phone("[Phone number]")], 60_000, undefined, undefined, 101);
    expect(await stepsOf(retry)).toEqual(["draft", "critic", "rewrite", "quality-retry", "!validation-repair"]);
  });

  it("a critic that says nothing", async () => {
    expect(await stepsOf(build([good, { text: " ", ms: 1 }, good], 60_000))).toEqual(["draft", "critic", "!rewrite"]);
  });

  it("but the critic is, when its list was cut and is used", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(never).mockImplementationOnce(soon);
    expect(await stepsOf(build([good, { ...list, ms: 60_000 }, good], 60_000))).toEqual(["draft", "critic", "rewrite"]);
  });
});

describe("a creation nobody can read", () => {
  it("keeps a readable draft", async () => {
    const run = build([{ text: page("Draft"), ms: 1 }, { text: "- better", ms: 1 }, { text: UNREADABLE, ms: 1 }]);
    expect(await finish(run)).toContain("Draft");
  });

  it("never fills the chat with code", async () => {
    const run = build([{ text: UNREADABLE, ms: 1 }, { text: "- better", ms: 1 }, { text: `${UNREADABLE} `.repeat(2), ms: 1 }, { text: UNREADABLE, ms: 1 }, { text: UNREADABLE, ms: 1 }]);
    expect(await finish(run)).toBe(BUILD_FAILED_TEXT);
    expect(run.calls()).toBe(5);
  });

  it("is started again from the request when the repair fails too, once, and every call is counted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = build([{ text: UNREADABLE, ms: 1 }, { text: UNREADABLE, ms: 1 }, { text: page("Fresh"), ms: 1 }], 60_000, 0);
    expect(await finish(run)).toContain("Fresh");
    expect(run.calls()).toBe(3);
    const prompt = JSON.stringify(run.model.doStreamCalls[2].prompt);
    expect(prompt).toContain("could not be read");
    expect(prompt).not.toContain("app/page.tsx");
    expect(mocks.recordModelUsage.mock.calls[0][0].usage.outputTokens).toBe(15);

    const logs = warn.mock.calls.flat().filter((line) => String(line).includes("builder.unreadable_step"));
    expect(logs.map((line) => JSON.parse(line))).toMatchObject([
      { step: "draft", reason: "file_not_text" },
      { step: "repair", reason: "file_not_text" },
    ]);
  });

  it("is not started again without the time for it, nor after a first restart", async () => {
    const late = build([{ text: UNREADABLE, ms: 60 }, { text: UNREADABLE, ms: 60 }, { text: page("Fresh"), ms: 1 }], 170, 0);
    expect(await finish(late)).toBe(BUILD_FAILED_TEXT);
    expect(late.calls()).toBe(2);

    mocks.saveMessage.mockClear();
    const endless = `<quill-artifact>${"PHN2ZyB3".repeat(600)}`;
    const twice = build([{ text: endless, ms: 60_000 }, { text: UNREADABLE, ms: 1 }, { text: UNREADABLE, ms: 1 }, { text: page("Fresh"), ms: 1 }], 60_000, 0);
    expect(await finish(twice)).toBe(BUILD_FAILED_TEXT);
    expect(twice.calls()).toBe(3);
  });

  it("leaves an answer in words as it is", async () => {
    const run = build([{ text: "Which colours do you want?", ms: 1 }, { text: "Which colours do you want?", ms: 1 }], 60_000, 0);
    expect(await finish(run)).toContain("Which colours");
    expect(run.calls()).toBe(2);
  });
});

describe("a first version that does not end", () => {
  const endless = `<quill-artifact>{"html":"<img src='data:image/svg+xml;base64,${"PHN2ZyB3".repeat(600)}`;

  it("is stopped at once and started again, and both calls are counted", async () => {
    const run = build([{ text: endless, ms: 60_000 }, { text: page("Second"), ms: 1 }], 60_000, 0);
    expect(await finish(run)).toContain("Second");
    expect(run.calls()).toBe(2);
    expect(run.model.doStreamCalls[0].abortSignal?.aborted).toBe(true);
    expect(JSON.stringify(run.model.doStreamCalls[1].prompt)).toContain("did not end");
    expect(mocks.recordModelUsage.mock.calls[0][0].usage.outputTokens).toBe(EXPECTED_OUTPUT_TOKENS.fast + 5);
  });

  it("is started again when it is only slow, after 85 s and not at the end of the time", async () => {
    const slow = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => {
      setTimeout(() => slow.abort(), 20);
      return slow.signal;
    });
    const run = build([{ text: "<quill-artifact>", ms: 60_000 }, { text: page("Second"), ms: 1 }], 270_000, 0);
    expect(await finish(run)).toContain("Second");
    expect(timeout.mock.calls[0][0]).toBeLessThanOrEqual(85_000);
  });

  it("is not started again when the first one used most of the cost limit", async () => {
    const calls = () => [{ text: endless, ms: 60_000 }, { text: page("Second"), ms: 1 }];
    await finish(build(calls(), 60_000, 0));
    const counted = mocks.recordModelUsage.mock.calls[0][0].usage;
    const both = estimateTextCostUsd({ provider: "google", model: "fake", ...counted });
    const small = build(calls(), 60_000, 0, both * 1.2);
    await finish(small);
    expect(small.calls()).toBe(1);
    const enough = build(calls(), 60_000, 0, both * 3);
    await finish(enough);
    expect(enough.calls()).toBe(2);
  });

  it("gives up after the second one", async () => {
    const run = build([{ text: endless, ms: 60_000 }, { text: endless, ms: 60_000 }], 60_000);
    expect(await finish(run)).toBe(BUILDER_INCOMPLETE_TEXT.length);
    expect(run.calls()).toBe(2);
  });

  it("lets the second one use all the time that is left", async () => {
    const slow = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => {
      setTimeout(() => slow.abort(), 20);
      return slow.signal;
    });
    await finish(build([{ text: "<quill-artifact>", ms: 60_000 }, { text: page("Second"), ms: 1 }], 270_000, 0));
    expect(timeout.mock.calls[1][0]).toBeGreaterThan(200_000);
  });

  it("is not started again when less than 20 s are left", async () => {
    const run = build([{ text: endless, ms: 60_000 }, { text: page("Second"), ms: 1 }], 19_000, 0);
    expect(await finish(run)).toBe(BUILDER_INCOMPLETE_TEXT.length);
    expect(run.calls()).toBe(1);
  });

  describe("endlessOutputCheck", () => {
    const image = "PHN2ZyB3".repeat(600);
    /** The answer in pieces of `size` characters: true when it is stopped. */
    const isStopped = (text: string, given = "", size = 7) => {
      const check = endlessOutputCheck(() => given);
      for (let at = 0; at < text.length; at += size) if (check(text.slice(at, at + size))) return true;
      return false;
    };

    it.each([1, 7, 100_000])("knows a run in pieces of %i characters, not a copy nor code", (size) => {
      expect(isStopped(`<img src="data:image/png;base64,${image}`, "", size)).toBe(true);
      expect(isStopped(`<img src="data:image/png;base64,${image}`, `Change ${image}`, size)).toBe(false);
      expect(isStopped(`${"PHN2ZyB3".repeat(400)}" alt="${"PHN2ZyB3".repeat(400)}">`, "", size)).toBe(false);
      expect(isStopped("const a = 1;\n".repeat(1_000), "", size)).toBe(false);
    });

    it("reads a long answer quickly", () => {
      const long = "PHN2ZyB3".repeat(37_500);
      const code = "const a = 1;\n".repeat(23_000);
      const start = performance.now();
      expect(isStopped(long, `Change ${long}`, 4)).toBe(false);
      expect(isStopped(code, code, 4)).toBe(false);
      expect(performance.now() - start).toBeLessThan(1_000);
    });
  });
});
