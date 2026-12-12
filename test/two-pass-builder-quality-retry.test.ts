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

import { buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";
import { analyzeArtifactQuality, shouldKeepQualityRetry, type BuilderArtifact } from "@/lib/builder/artifacts";

const DRAFT = "Here is a short landing page outline for your bakery.";
const CRITIC = "- add real CSS";

// One streamText result per call, in the order the builder makes them.
function modelSays(...texts: string[]) {
  for (const text of texts) {
    mocks.streamText.mockImplementationOnce(() => ({
      textStream: (async function* () {
        yield text;
      })(),
      usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
      providerMetadata: Promise.resolve(undefined),
    }));
  }
}

async function run() {
  const stream = buildTwoPassBuilderStream({
    userInput: "A landing page for my bakery",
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
  const chunks: Array<{ type: string }> = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value as { type: string });
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.saveMessage.mockResolvedValue({ id: "m1" });
  mocks.recordModelUsage.mockResolvedValue(undefined);
});


// Viewport, hero, CTA and pricing, but only Tailwind classes: no CSS of its own (capped at 40).
const UNSTYLED_HTML =
  '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
  '<body><h1 class="text-5xl">Bakery</h1><a class="btn" href="#">Get started</a><section>Pricing</section></body></html>';
// Real CSS, but no viewport and no pricing or testimonials: better than the original, under the threshold (70).
const STYLED_WEAK_HTML =
  "<html><head><style>body{font-family:system-ui;margin:0} h1{font-size:3rem}</style></head>" +
  '<body><h1>Bakery</h1><a href="#">Get started</a></body></html>';

function page(html: string): BuilderArtifact {
  return { artifactVersion: 1, type: "page", title: "Bakery", payload: { html } } as BuilderArtifact;
}

function envelope(html: string): string {
  return `<quill-artifact>${JSON.stringify(page(html))}</quill-artifact>`;
}

function savedContent(): string {
  return mocks.saveMessage.mock.calls.at(-1)?.[0].content ?? "";
}

describe("shouldKeepQualityRetry", () => {
  it("keeps a retry that reaches the threshold, or that beats the original score", () => {
    expect(shouldKeepQualityRetry({ score: 40 }, { score: 72 }, 72)).toBe(true);
    expect(shouldKeepQualityRetry({ score: 40 }, { score: 58 }, 72)).toBe(true);
  });

  it("drops a retry under the threshold that is not better than the original", () => {
    expect(shouldKeepQualityRetry({ score: 58 }, { score: 58 }, 72)).toBe(false);
    expect(shouldKeepQualityRetry({ score: 58 }, { score: 40 }, 72)).toBe(false);
  });
});

describe("two-pass builder: quality retry", () => {
  it("keeps a retry that adds real CSS even when it stays under the threshold", async () => {
    const original = analyzeArtifactQuality(page(UNSTYLED_HTML)).score;
    const retried = analyzeArtifactQuality(page(STYLED_WEAK_HTML)).score;
    expect(original).toBeLessThanOrEqual(40);
    expect(retried).toBeGreaterThan(original);
    expect(retried).toBeLessThan(70);

    modelSays(DRAFT, CRITIC, envelope(UNSTYLED_HTML), envelope(STYLED_WEAK_HTML));
    await run();

    expect(mocks.streamText).toHaveBeenCalledTimes(4); // draft, critic, rewrite, quality retry
    expect(savedContent()).toContain("font-family:system-ui");
  });

  it("keeps the original when the retry scores worse", async () => {
    modelSays(DRAFT, CRITIC, envelope(STYLED_WEAK_HTML), envelope(UNSTYLED_HTML));
    await run();

    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(savedContent()).toContain("font-family:system-ui");
  });
});
