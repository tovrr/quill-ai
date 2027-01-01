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
import { PAGE_QUALITY_RULES, REQUEST_FIDELITY_RULES } from "@/lib/builder/request-rules";
import { analyzeArtifactQuality, type BuilderArtifact } from "@/lib/builder/artifacts";

// Unstyled (class names without CSS): capped at 40.
const UNSTYLED_HTML =
  '<html><head><meta name="viewport" content="width=device-width"></head><body>' +
  '<h1 class="text-5xl">BeanBox</h1><a class="btn" href="#s">Get started</a></body></html>';
// Styled but missing the H1, the viewport tag and a mobile media query: scores 58, below 70.
const STYLED_BELOW_TARGET_HTML =
  "<html><head><style>body{font-family:system-ui} h1{font-size:3rem}</style></head><body>" +
  '<h2>BeanBox</h2><a href="#s">Get started</a></body></html>';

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

async function run(userInput = "A landing page for my coffee subscription", openCreation?: { lastArtifactType: "page" }) {
  const stream = buildTwoPassBuilderStream({
    userInput,
    openCreation,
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

describe("two-pass builder: quality retry of a title that cannot be read", () => {
  const titled = (background: string) =>
    `<html><head><meta name="viewport" content="width=device-width"><style>.hero{background:${background};color:#fff} @media (max-width: 600px){.hero{padding:1rem}}</style></head>` +
    '<body><section class="hero"><h1>BeanBox</h1><a href="#s">Get started</a></section></body></html>';

  it("saves the corrected page", async () => {
    modelSays("A draft", "- nothing", envelope(titled("#e0f7fa")), envelope(titled("#0b3d91")));
    await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(mocks.streamText.mock.calls[3][0].prompt).toContain('The title "BeanBox" is white on a pale background');
    expect(savedHtml()).toContain("#0b3d91");
  });

  it("asks nothing more for a readable title", async () => {
    modelSays("A draft", "- nothing", envelope(titled("#0b3d91")));
    await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(3);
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

describe("two-pass builder: the page follows the request", () => {
  const COUNTER_REQUEST = 
    "Build a simple one-page landing page for a fictional bakery called Test Bakery: a title, a short text, and one button that shows a counter of clicks.";
  // Used to score 34 and go back to the model for a CTA, pricing and testimonials.
  const COUNTER_HTML =
    "<html><head><style>body{font-family:system-ui}</style></head><body><h1>Test Bakery</h1><p>Press it.</p>" +
    '<button id="b">0</button><script>let n=0;b.onclick=()=>{b.textContent=++n}</script></body></html>';

  const promptOfCall = (index: number) => String(mocks.streamText.mock.calls[index]?.[0]?.prompt ?? "");

  it("does not send a simple page back for sections nobody asked for", async () => {
    modelSays("A draft", "- fine", envelope(COUNTER_HTML));

    await run(COUNTER_REQUEST);

    expect(mocks.streamText).toHaveBeenCalledTimes(3);
    expect(savedHtml()).toBe(COUNTER_HTML);
    expect(analyzeArtifactQuality(page(COUNTER_HTML)).recommendations.join(" ")).not.toMatch(/pricing|testimonial/i);
  });

  it("gives the user request to the quality retry, without asking for extra sections", async () => {
    const unstyled = COUNTER_HTML.replace(/<style>.*<\/style>/, "");
    modelSays("A draft", "- fine", envelope(unstyled), envelope(COUNTER_HTML));

    await run(COUNTER_REQUEST);

    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(promptOfCall(3)).toContain(COUNTER_REQUEST);
    expect(promptOfCall(3)).not.toMatch(/add a pricing section|add testimonials/i);
  });

  it("tells every pass to build what the request names and nothing more", async () => {
    modelSays("A draft", "- fine", envelope(COUNTER_HTML));

    await run(COUNTER_REQUEST);

    expect(promptOfCall(1)).toContain("Never suggest a section or feature the request does not call for");
    expect(promptOfCall(2)).toContain(REQUEST_FIDELITY_RULES);
    // The page rules no longer order a menu, a footer or a pricing section.
    expect(PAGE_QUALITY_RULES.join("\n")).not.toMatch(/include a fully responsive header|pricing|testimonials/i);
  });

  it("keeps the same rules when it repairs an output that is not a valid artifact", async () => {
    modelSays("A draft", "- fine", "Sorry, no artifact here.", envelope(COUNTER_HTML));

    await run(COUNTER_REQUEST);

    expect(promptOfCall(3)).toContain("Candidate output to repair:");
    expect(promptOfCall(3)).toContain(COUNTER_REQUEST);
    expect(promptOfCall(3)).toContain(REQUEST_FIDELITY_RULES);
  });
});

describe("the name of the business through the passes", () => {
  const good = (name: string, extra = "") =>
    `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>body{font-family:system-ui;line-height:1.6}h1{font-size:3rem}@media (max-width:600px){h1{font-size:2rem}}</style></head><body><header><h1>${name}</h1></header><main><p>Fresh bread every day.${extra}</p><a href="#s">Order</a></main></body></html>`;

  it.each([
    ["label", "A site for my bakery", "[Company name]"],
    ["given name", "A site for my bakery\n\nCompany name: Chez Paul", "Chez Paul"],
  ])("keeps the draft when the rewrite makes up a name (%s)", async (_case, request, name) => {
    modelSays(envelope(good(name)), "- Add detail", envelope(good("Golden Crust", " Baked with care in our own oven.")));
    await run(request);
    expect(savedHtml()).toContain(name);
    expect(savedHtml()).not.toContain("Golden Crust");
  });

  it("takes a rewrite that puts the name in place of the label of an open creation", async () => {
    modelSays(envelope(good("[Company name]")), "- The name is missing", envelope(good("Chez Paul", " Baked with care in our own oven.")));
    await run("Our name is Chez Paul", { lastArtifactType: "page" });
    expect(savedHtml()).toContain("Chez Paul");
  });

  it("takes the rewrite when it keeps the label", async () => {
    modelSays(envelope(good("[Company name]")), "- Add detail", envelope(good("[Company name]", " Baked with care in our own oven.")));
    await run("A site for my bakery");
    expect(savedHtml()).toContain("Baked with care");
    expect(savedHtml()).toContain("[Company name]");
  });

  it("refuses a quality retry that makes up a name", async () => {
    const weak = (name: string) => `<html><head><style>body{font-family:system-ui}</style></head><body><h2>${name}</h2><a href="#s">Order</a></body></html>`;
    modelSays(envelope(weak("[Company name]")), "- Add detail", envelope(weak("[Company name] bakery")), envelope(good("Golden Crust")));
    await run("A site for my bakery");
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(savedHtml()).toContain("[Company name] bakery");
  });

  it("tells every pass to keep the name", async () => {
    modelSays(envelope(good("[Company name]")), "- Add detail", envelope(good("[Company name]", " More.")));
    await run("A site for my bakery");
    const prompts = mocks.streamText.mock.calls.slice(1, 3).map(([call]) => call.prompt as string);
    for (const prompt of prompts) expect(prompt).toContain("[Company name]");
    expect(prompts[1]).toContain("keep the name it gives the business");
  });
});
