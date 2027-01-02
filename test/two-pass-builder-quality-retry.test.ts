import type { ModelMessage } from "ai";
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
import { FACT_RULES, KEEP_FACTS_RULE, PAGE_QUALITY_RULES, REQUEST_FIDELITY_RULES, withRules } from "@/lib/builder/request-rules";
import { losesLabels, withoutLabelRemarks } from "@/lib/builder/fact-labels";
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

async function run(userInput = "A landing page for my coffee subscription", modelMessages: ModelMessage[] = []) {
  const stream = buildTwoPassBuilderStream({
    userInput,
    requestedBuilderTarget: "page",
    model: {} as never,
    modelId: "fake-model-id",
    provider: "google",
    modelMessages,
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

describe("two-pass builder: facts the user did not give", () => {
  const LABELLED_HTML =
    '<html><head><meta name="viewport" content="width=device-width"><style>@media (max-width: 640px){h1{font-size:2rem}}</style></head>' +
    "<body><h1>Bike repairs</h1><p>[Phone number]</p></body></html>";
  const promptOfCall = (index: number) => String(mocks.streamText.mock.calls[index]?.[0]?.prompt ?? "");

  it("tells every pass that sees only the last message to keep the facts and the labels of the draft", async () => {
    // Draft, critic, a rewrite that cannot be read, its repair below target, the quality retry.
    modelSays("A draft", "- fine", "Sorry, no artifact here.", envelope(STYLED_BELOW_TARGET_HTML), envelope(LABELLED_HTML));

    await run("Make the title bigger");

    expect(mocks.streamText).toHaveBeenCalledTimes(5);
    for (const index of [1, 2, 3, 4]) expect(promptOfCall(index)).toContain(KEEP_FACTS_RULE);
  });

  it("does not send a page back for its labels to fill in", () => {
    expect(analyzeArtifactQuality(page(LABELLED_HTML))).toMatchObject({ score: 100, issues: [], recommendations: [] });
  });

  it("gives the draft the whole brief and the whole rules, however long the brief is", async () => {
    modelSays("A draft", "- fine", envelope(LABELLED_HTML));
    const brief = `Build a page. ${"We repair bikes in Namur. ".repeat(110)}Call 081 00 00 00.`;

    await run("Build a page", withRules([{ role: "user", content: brief }], FACT_RULES));

    const sent = JSON.stringify(mocks.streamText.mock.calls[0][0].messages);
    expect(sent).toContain(brief);
    for (const rule of FACT_RULES.split("\n")) expect(sent).toContain(JSON.stringify(rule).slice(1, -1));
  });

  it("keeps the draft when the rewrite fills its labels with made-up facts", async () => {
    const filled = LABELLED_HTML.replace("[Phone number]", "081 11 22 33");
    modelSays(envelope(LABELLED_HTML), "- fine", envelope(filled));

    await run();

    expect(savedHtml()).toBe(LABELLED_HTML);
  });

  it.each([
    ["label", "A site for my shop", "[Company name]"],
    ["given name", "A site for my shop\n\nCompany name: Chez Paul", "Chez Paul"],
  ])("keeps the draft when the rewrite makes up a company name (%s)", async (_case, request, name) => {
    const named = (value: string) => LABELLED_HTML.replace("Bike repairs", value);
    modelSays(envelope(named(name)), "- fine", envelope(named("Golden Crust")));

    await run(request);

    expect(savedHtml()).toBe(named(name));
  });

  it("does not pass on the advice to fill the labels", async () => {
    modelSays(envelope(LABELLED_HTML), "- Placeholder values need actual data.\n- `[Phone number]` is missing.\n- The title is too small.", envelope(LABELLED_HTML));

    await run();

    expect(promptOfCall(2)).toContain("- The title is too small.");
    expect(promptOfCall(2)).not.toMatch(/actual data|is missing/);
    expect(withoutLabelRemarks("- Use [0] and a[Key]")).toBe("- Use [0] and a[Key]");
  });

  it("keeps the page when the quality retry fills its labels", async () => {
    const weak = STYLED_BELOW_TARGET_HTML.replace("</h2>", "</h2><p>[Price]</p>");
    modelSays(envelope(weak), "- fine", envelope(weak.replace("Get started", "Start")), envelope(LABELLED_HTML.replace("[Phone number]", "$19")));

    await run();

    expect(savedHtml()).toContain("[Price]");
  });

  it("takes a rewrite that rewords or moves the labels, or adds some", async () => {
    const reworded = LABELLED_HTML.replace("[Phone number]", "[Your phone number] [Opening hours]");
    modelSays(envelope(LABELLED_HTML), "- fine", envelope(reworded));

    await run();

    expect(savedHtml()).toBe(reworded);
  });

  it("reads no label in code, classes or links", () => {
    const code = page('<a class="bg-[Red] w-[10px]">[Docs](x)</a><script>a[Key]; /[A-Z]/; b[0]; ["Mon", "Tue"]</script>');
    expect(losesLabels(code, page("<p>x</p>"))).toBe(false);
    expect(losesLabels(page("<p>[Numéro de téléphone] [Avis client]</p>"), page("<p>[Avis client]</p>"))).toBe(true);
  });

  it("counts a label as the reader sees it", () => {
    const labels = (text: string, than: string) => losesLabels(page(`<p>${than}</p>`), page(`<p>${text}</p>`));
    for (const label of ["[Horaires d'ouverture]", "[Horaires d&#39;ouverture]", "[Horaires d&#x27;ouverture]", "[Horaires d&apos;ouverture]", "[Num&eacute;ro]", "[Rue, ville]", "[Prix en €]", "[Prix&nbsp;&euro;]", "[votre adresse]", "[E-mail]", "[電話番号]", "[رقم الهاتف]"]) {
      expect(labels("7h30 - 19h", label), label).toBe(true);
      expect(labels("[Horaires d&#39;ouverture]", label), label).toBe(false);
    }
  });

  it("counts a one-word label with punctuation around it", () => {
    for (const text of ["Address: [Address], Brussels", "Prix : [Prix], TVA comprise", "([Price])", "Call us ([Phone]) or write.", "Tel: [Phone], Email:"]) {
      expect(losesLabels(page(`<p>${text}</p>`), page("<p>x</p>")), text).toBe(true);
    }
    expect(losesLabels(page("<p>Tel: [Phone], Email: [Email]</p>"), page("<p>Tel: [Phone], Email: a@b.be</p>"))).toBe(true);
    expect(withoutLabelRemarks("- Contact: [Phone], use real\n- Replace [votre adresse] with actual data\n- Input fields: replace placeholder text with actual data")).toBe("");
  });

  it("reads no label in the code of an app, and reads those of its text", () => {
    const app = (code: string): BuilderArtifact => ({ type: "react-app", title: "App", payload: { files: { "src/App.jsx": code } } }) as never;
    const nothing = app("export default 1");
    for (const code of ["plugins: [React],", "const list = [User, Post];", "/[A-Fa-f0-9]/", "/^[A-Za-z0-9._-]+$/", "const [open, setOpen] = x", "map[Key]", "<Foo plugins={[React]} />", "items.map((x) => [User])", "return [User, Post];"]) {
      expect(losesLabels(app(code), nothing), code).toBe(false);
    }
    for (const code of ["<p>Tel: [Phone number]</p>", "<b>[Prix]</b>", 'price: "[Price]",', "<p>[Horaires d&apos;ouverture]</p>", "<p>Address: [Address], Brussels</p>", "<p>([Price])</p>", 'text: "Prix : [Prix], TVA comprise",']) {
      expect(losesLabels(app(code), nothing), code).toBe(true);
    }
  });

  it("keeps the advice about the placeholder of a form field", () => {
    const advice = "- Email input has only a placeholder, no <label>.";
    expect(withoutLabelRemarks(`${advice}\n- Replace placeholder prices.`)).toBe(advice);
  });

  it("never orders social proof", () => {
    expect(PAGE_QUALITY_RULES.join("\n")).not.toMatch(/social proof/i);
  });
});
