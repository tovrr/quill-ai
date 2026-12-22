import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  saveMessage: vi.fn(),
  createArtifactVersion: vi.fn(),
  recordModelUsage: vi.fn(),
  recordBuilderMetric: vi.fn(),
  validateGeneratedModule: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));
vi.mock("@/lib/data/db-helpers", () => ({
  saveMessage: mocks.saveMessage,
  createArtifactVersion: mocks.createArtifactVersion,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/builder/metrics", () => ({ recordBuilderMetric: mocks.recordBuilderMetric }));
vi.mock("@/lib/tools/validator", () => ({ validateGeneratedModule: mocks.validateGeneratedModule }));

import { buildTwoPassBuilderStream, shouldAcceptQualityRetry } from "@/lib/chat/two-pass-builder";
import { analyzeArtifactQuality, type BuilderArtifact } from "@/lib/builder/artifacts";

// Unstyled (Tailwind classes only): capped at 40.
const UNSTYLED_HTML =
  '<html><head><meta name="viewport" content="width=device-width"></head><body>' +
  '<h1 class="text-5xl">BeanBox</h1><a class="btn" href="#s">Get started</a></body></html>';
// Styled but missing the viewport tag and the recommended sections: scores 58, below 70.
const STYLED_BELOW_TARGET_HTML =
  "<html><head><style>body{font-family:system-ui} h1{font-size:3rem}</style></head><body>" +
  '<h1>BeanBox</h1><a href="#s">Get started</a></body></html>';

function page(html: string): BuilderArtifact {
  return { artifactVersion: 1, type: "page", title: "BeanBox", payload: { html } } as BuilderArtifact;
}

function envelope(html: string): string {
  return `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "BeanBox", payload: { html } } })}</quill-artifact>`;
}

function modelSays(...texts: string[]) {
  for (const text of texts) {
    mocks.streamText.mockImplementationOnce(() => ({
      textStream: (async function* () {
        yield text;
      })(),
      usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
      finishReason: Promise.resolve("stop"),
      providerMetadata: Promise.resolve(undefined),
    }));
  }
}

async function run() {
  const stream = buildTwoPassBuilderStream({
    userInput: "A landing page for my coffee subscription",
    requestedBuilderTarget: "page",
    model: {} as never,
    modelId: "fake-model-id",
    provider: "google",
    modelMessages: [],
    systemPrompt: "system",
    qualityRetryThreshold: 70,
    shouldPersist: true,
    userId: "user-1",
    chatId: "chat-1",
    selectedMode: "advanced",
  });
  const reader = stream.getReader();
  for (;;) {
    const { done } = await reader.read();
    if (done) return;
  }
}

function savedHtml(): string {
  return mocks.createArtifactVersion.mock.calls.at(-1)?.[0]?.payload?.html ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.saveMessage.mockResolvedValue({ id: "m1" });
  mocks.createArtifactVersion.mockResolvedValue({ id: "v1" });
  mocks.recordModelUsage.mockResolvedValue(undefined);
});

describe("shouldAcceptQualityRetry", () => {
  const unstyled = page(UNSTYLED_HTML);
  const styled = page(STYLED_BELOW_TARGET_HTML);

  it("fixtures score as described", () => {
    expect(analyzeArtifactQuality(unstyled).score).toBe(40);
    expect(analyzeArtifactQuality(styled).score).toBe(58);
  });

  it("accepts a retry that reaches the threshold", () => {
    expect(shouldAcceptQualityRetry({ original: styled, originalScore: 58, retried: styled, retriedScore: 80, threshold: 70 })).toBe(true);
  });

  it("accepts a retry below the threshold that beats the original", () => {
    expect(shouldAcceptQualityRetry({ original: unstyled, originalScore: 40, retried: styled, retriedScore: 58, threshold: 70 })).toBe(true);
  });

  it("accepts a page that gains its own CSS with a score close to the original and no new issue", () => {
    expect(
      shouldAcceptQualityRetry({
        original: unstyled,
        originalScore: 40,
        originalIssues: ["Too few sections"],
        retried: styled,
        retriedScore: 32,
        retriedIssues: ["Too few sections"],
        threshold: 70,
      }),
    ).toBe(true);
  });

  it("rejects a newly styled page that scores more than 10 below the original", () => {
    expect(shouldAcceptQualityRetry({ original: unstyled, originalScore: 40, retried: styled, retriedScore: 29, threshold: 70 })).toBe(false);
    expect(shouldAcceptQualityRetry({ original: unstyled, originalScore: 40, retried: styled, retriedScore: 30, threshold: 70 })).toBe(true);
  });

  it("rejects a newly styled page that brings a new issue", () => {
    expect(
      shouldAcceptQualityRetry({
        original: unstyled,
        originalScore: 40,
        originalIssues: ["No CSS of its own"],
        retried: styled,
        retriedScore: 35,
        retriedIssues: ["Missing call to action"],
        threshold: 70,
      }),
    ).toBe(false);
  });

  it("rejects a retry that is neither better nor newly styled", () => {
    expect(shouldAcceptQualityRetry({ original: styled, originalScore: 58, retried: styled, retriedScore: 52, threshold: 70 })).toBe(false);
    expect(shouldAcceptQualityRetry({ original: unstyled, originalScore: 40, retried: unstyled, retriedScore: 40, threshold: 70 })).toBe(false);
  });
});

describe("two-pass builder: quality retry of an unstyled page", () => {
  it("keeps the styled retry scoring 58, not the unstyled original capped at 40", async () => {
    // draft, critic, rewrite (unstyled page), quality retry (styled, below the 70 target)
    modelSays("A draft", "- add styles", envelope(UNSTYLED_HTML), envelope(STYLED_BELOW_TARGET_HTML));

    await run();

    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(savedHtml()).toContain("<style>");
  });

  it("keeps the original when the retry is worse and gains nothing", async () => {
    const worse = UNSTYLED_HTML.replace('<meta name="viewport" content="width=device-width">', "");
    modelSays("A draft", "- add styles", envelope(UNSTYLED_HTML), envelope(worse));

    await run();

    expect(savedHtml()).toContain('name="viewport"');
  });
});
