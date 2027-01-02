import type { ModelMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  limits: [] as number[],
  streamText: vi.fn(),
  saveMessage: vi.fn(),
  createArtifactVersion: vi.fn(),
  recordModelUsage: vi.fn(),
  recordBuilderMetric: vi.fn(),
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
vi.mock("@/lib/tools/time-limit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tools/time-limit")>();
  return { ...real, withinTime: <T>(ms: number, work: () => T) => (mocks.limits.push(ms), real.withinTime(ms, work)) };
});
// The real validator runs: these tests cover the whole path from model output to the note.

import { parseBuilderArtifact, type BuilderArtifact } from "@/lib/builder/artifacts";
import { toTaggedFiles } from "@/lib/builder/tagged-files";
import { KEEP_FACTS_RULE, REQUEST_FIDELITY_RULES } from "@/lib/builder/request-rules";
import {
  buildTwoPassBuilderStream,
  buildValidationRepairPrompt,
  formatValidationNote,
  isRepairableValidation,
  shouldAcceptValidationRepair,
} from "@/lib/chat/two-pass-builder";
import type { ValidationResult } from "@/lib/tools/validator";

const GOOD_FILES = {
  "src/index.jsx": 'import App from "./App";\nexport default App;\n',
  "src/App.jsx": "export default function App() {\n  return <main>Hello</main>;\n}\n",
};
const BROKEN_FILES = {
  "src/index.jsx": 'import App from "./App";\nexport default App;\n',
  "src/App.jsx": "export default function App() {\n  return <main>Hello;\n}\n",
};
const HALF_FIXED_FILES = { ...BROKEN_FILES, "src/index.jsx": GOOD_FILES["src/index.jsx"] };
const TWO_BROKEN_FILES = { ...BROKEN_FILES, "src/Footer.jsx": "export default function Footer() {\n  return <footer>Bye;\n}\n" };
// One unsafe path stops the validator at a single issue: the rest of the bundle is never checked.
const UNSAFE_PATH_FILES = { ...BROKEN_FILES, "../outside.js": "export const x = 1;\n" };

function envelope(files: Record<string, string>): string {
  return `<quill-artifact>${JSON.stringify({
    artifactVersion: 1,
    artifact: { type: "react-app", title: "Hello", payload: { files } },
  })}</quill-artifact>`;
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

type Chunk = { type: string; id?: string; delta?: string };

async function run(qualityRetryThreshold = 0, improveUntil?: number, modelMessages: ModelMessage[] = []): Promise<Chunk[]> {
  const stream = buildTwoPassBuilderStream({
    userInput: "A hello world React app",
    requestedBuilderTarget: "react-app",
    model: {} as never,
    modelId: "fake-model-id",
    provider: "google",
    modelMessages,
    systemPrompt: "system",
    // No quality retry: these tests count the validation repair call alone.
    qualityRetryThreshold,
    improveUntil,
    shouldPersist: true,
    userId: "user-1",
    chatId: "chat-1",
    selectedMode: "advanced",
  });
  const chunks: Chunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value as Chunk);
  }
}

function textOf(chunks: Chunk[], id: string): string {
  return chunks
    .filter((c) => c.type === "text-delta" && c.id === id)
    .map((c) => c.delta)
    .join("");
}

function usageMetadata() {
  return mocks.recordModelUsage.mock.calls.at(-1)?.[0]?.providerMetadata;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.saveMessage.mockResolvedValue({ id: "m1" });
  mocks.createArtifactVersion.mockResolvedValue({ id: "v1" });
  mocks.recordModelUsage.mockResolvedValue(undefined);
});

describe("validation helpers", () => {
  const syntax: ValidationResult = {
    success: false,
    exitCode: 1,
    issues: [{ file: "src/App.jsx", line: 2, column: 10, kind: "syntax", message: "TS17008: JSX element 'main' has no corresponding closing tag." }],
  };

  it("repairs syntax, JSON and import errors, not refused paths or limits", () => {
    expect(isRepairableValidation(syntax)).toBe(true);
    expect(isRepairableValidation({ success: true, exitCode: 0, issues: [] })).toBe(false);
    expect(isRepairableValidation(undefined)).toBe(false);
    expect(isRepairableValidation({ success: false, exitCode: 1, issues: [{ file: "x", kind: "limit", message: "Too many files" }] })).toBe(false);
    expect(isRepairableValidation({ success: false, exitCode: 1, issues: [{ file: "x", kind: "path", message: "Unsafe" }] })).toBe(false);
  });

  it("accepts a repair that validates or has fewer issues", () => {
    const two: ValidationResult = { ...syntax, issues: [...syntax.issues!, ...syntax.issues!] };
    expect(shouldAcceptValidationRepair(two, { success: true, exitCode: 0, issues: [] })).toBe(true);
    expect(shouldAcceptValidationRepair(two, syntax)).toBe(true);
    expect(shouldAcceptValidationRepair(syntax, syntax)).toBe(false);
    expect(shouldAcceptValidationRepair(syntax, undefined)).toBe(false);
  });

  it("never accepts a repair whose bundle has a refused path or a size limit", () => {
    const two: ValidationResult = { ...syntax, issues: [...syntax.issues!, ...syntax.issues!] };
    const path: ValidationResult = { success: false, exitCode: 1, issues: [{ file: "../x", kind: "path", message: "Unsafe" }] };
    const limit: ValidationResult = { success: false, exitCode: 1, issues: [{ file: "src/big.js", kind: "limit", message: "Too large" }] };
    expect(shouldAcceptValidationRepair(two, path)).toBe(false);
    expect(shouldAcceptValidationRepair(two, limit)).toBe(false);
  });

  it("compares the full issue counts, past the validator's cap of listed issues", () => {
    const listed = Array.from({ length: 50 }, () => syntax.issues![0]);
    const before: ValidationResult = { success: false, exitCode: 1, issues: listed, totalIssues: 120 };
    const after: ValidationResult = { success: false, exitCode: 1, issues: listed, totalIssues: 60 };
    expect(shouldAcceptValidationRepair(before, after)).toBe(true);
    expect(shouldAcceptValidationRepair(after, before)).toBe(false);
    const note = formatValidationNote(before);
    expect(note).toMatch(/^\*\*Heads-up:\*\* Nirlo found 120 problems/);
    expect(note).toContain("… and 115 more");
    expect(buildValidationRepairPrompt("A hello app", "react-app", "{}", listed, 120)).toContain("- … 100 more");
  });

  it("lists the errors with their place in the repair prompt", () => {
    const prompt = buildValidationRepairPrompt("A hello app", "react-app", "<quill-artifact>{}</quill-artifact>", syntax.issues!);
    expect(prompt).toContain(REQUEST_FIDELITY_RULES);
    expect(prompt).toContain(KEEP_FACTS_RULE);
    expect(prompt).toContain("src/App.jsx:2:10 TS17008");
    expect(prompt).toContain("Keep the same artifact type");
    expect(prompt).toContain("<quill-artifact>{}</quill-artifact>");
  });

  it("keeps each issue on one line in the note", () => {
    const note = formatValidationNote({
      success: false,
      exitCode: 1,
      issues: [{ file: "src/a.js", line: 1, column: 1, kind: "syntax", message: "bad\n- injected line" }],
    });
    expect(note).toContain("- `src/a.js:1:1 bad - injected line`");
    expect(note).not.toMatch(/^- injected/m);
  });

  it("formats a short note with at most 5 issues", () => {
    const many: ValidationResult = { success: false, exitCode: 1, issues: Array.from({ length: 7 }, () => syntax.issues![0]) };
    const note = formatValidationNote(many);
    expect(note).toMatch(/^\*\*Heads-up:\*\* Nirlo found 7 problems/);
    expect(note.match(/^- `src\/App\.jsx:2:10/gm)).toHaveLength(5);
    expect(note).toContain("… and 2 more");
  });
});

describe("buildTwoPassBuilderStream: validation repair", () => {
  it("makes no repair call and shows no note for valid code", async () => {
    modelSays("draft", "critic", envelope(GOOD_FILES));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(3);
    expect(textOf(chunks, "validation-note")).toBe("");
    expect(usageMetadata().artifactValidation.success).toBe(true);
    expect(usageMetadata().artifactValidationRepair).toBeUndefined();
  });

  it("repairs broken code once and keeps the fixed bundle", async () => {
    modelSays("draft", "critic", envelope(BROKEN_FILES), envelope(GOOD_FILES));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(mocks.streamText.mock.calls[3][0].prompt).toContain("src/App.jsx:");
    expect(textOf(chunks, "final")).toContain("<main>Hello</main>");
    expect(textOf(chunks, "validation-note")).toBe("");
    expect(mocks.createArtifactVersion.mock.calls[0][0].payload.files["src/App.jsx"]).toContain("</main>");
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: true, issuesAfter: 0 });
  });

  it("makes no repair call when too little time is left to check it, and still shows the note", async () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 1_600));
    modelSays("draft", "critique", envelope(BROKEN_FILES));
    const chunks = await run().finally(() => clock.mockRestore());
    expect(mocks.streamText).toHaveBeenCalledTimes(3);
    expect(textOf(chunks, "validation-note")).toContain("src/App.jsx");
  });

  it("keeps the original and shows the note when the repair is no better", async () => {
    modelSays("draft", "critic", envelope(BROKEN_FILES), envelope(HALF_FIXED_FILES));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    const note = textOf(chunks, "validation-note");
    expect(note).toMatch(/Heads-up:\*\* Nirlo found \d+ problem/);
    expect(note).toContain("src/App.jsx");
    const saved = mocks.saveMessage.mock.calls[0][0];
    expect(saved.parts).toHaveLength(2);
    expect(saved.parts[1].text).toBe(note);
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: false });
  });

  it("keeps the original when the repair adds a refused path, even over several syntax errors", async () => {
    modelSays("draft", "critic", envelope(TWO_BROKEN_FILES), envelope(UNSAFE_PATH_FILES));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    const savedFiles = mocks.createArtifactVersion.mock.calls[0][0].payload.files;
    expect(Object.keys(savedFiles)).not.toContain("../outside.js");
    expect(savedFiles["src/Footer.jsx"]).toBeDefined();
    expect(textOf(chunks, "validation-note")).toMatch(/Nirlo found 6 problems/);
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: false, issuesBefore: 6, issuesAfter: 1 });
  });

  it("makes no repair call when the loop guard stopped the rewrite, and still shows the note", async () => {
    modelSays(envelope(BROKEN_FILES), "critic", envelope(BROKEN_FILES));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(3);
    expect(usageMetadata().builderLoopGuard).toBe("identical_rewrite");
    expect(usageMetadata().artifactValidationRepair).toBeUndefined();
    expect(textOf(chunks, "validation-note")).toContain("Heads-up");
  });

  it("takes a repair that builds, even with a label less", async () => {
    const labelled = { ...BROKEN_FILES, "src/App.jsx": BROKEN_FILES["src/App.jsx"].replace("Hello", "Call [Phone number]") };
    modelSays("draft", "critic", envelope(labelled), envelope(GOOD_FILES));
    await run();
    expect(mocks.createArtifactVersion.mock.calls[0][0].payload.files["src/App.jsx"]).toBe(GOOD_FILES["src/App.jsx"]);
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ accepted: true, issuesAfter: 0 });
    expect(vi.mocked(console.warn).mock.calls.flat().join()).toContain("builder.lost_labels");
  });

  it("refuses a repair that fills a label and still has errors", async () => {
    const labelled = { ...TWO_BROKEN_FILES, "src/App.jsx": TWO_BROKEN_FILES["src/App.jsx"].replace("Hello", "Call [Phone number]") };
    const filled = { ...TWO_BROKEN_FILES, "src/App.jsx": GOOD_FILES["src/App.jsx"].replace("Hello", "Call 081 11 22 33") };
    modelSays("draft", "critic", envelope(labelled), envelope(filled));
    await run();
    expect(mocks.createArtifactVersion.mock.calls[0][0].payload.files["src/App.jsx"]).toContain("[Phone number]");
    const { issuesBefore, issuesAfter, accepted } = usageMetadata().artifactValidationRepair;
    expect(accepted).toBe(false);
    expect(issuesAfter).toBeLessThan(issuesBefore);
  });

  it("keeps the files that a repair leaves out", async () => {
    modelSays("draft", "critic", envelope(BROKEN_FILES), envelope({ "src/App.jsx": GOOD_FILES["src/App.jsx"] }));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(mocks.createArtifactVersion.mock.calls[0][0].payload.files).toEqual({ ...BROKEN_FILES, "src/App.jsx": GOOD_FILES["src/App.jsx"] });
    expect(textOf(chunks, "validation-note")).toBe("");
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: true, issuesAfter: 0 });
  });

  it("keeps a file that a repair asks to remove", async () => {
    const removed = Object.keys(BROKEN_FILES).find((path) => path !== "src/App.jsx");
    modelSays("draft", "critic", envelope(BROKEN_FILES), `<quill-changes>\n<quill-file path="src/App.jsx">\n${GOOD_FILES["src/App.jsx"]}\n</quill-file>\n<quill-delete path="${removed}" />\n</quill-changes>`);
    const chunks = await run();
    expect(Object.keys(mocks.createArtifactVersion.mock.calls[0][0].payload.files)).toEqual(Object.keys(BROKEN_FILES));
    expect(textOf(chunks, "validation-note")).toBe("");
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: true });
  });

  it("keeps the original, shows the note and counts the tokens when the repair fails mid-stream", async () => {
    modelSays("draft", "critic", envelope(BROKEN_FILES));
    mocks.streamText.mockImplementationOnce(() => ({
      textStream: (async function* () {
        yield "<quill-artifact>";
        throw new Error("provider reset");
      })(),
      usage: Promise.resolve({ inputTokens: 1000, outputTokens: 7, totalTokens: 1007 }),
      finishReason: Promise.resolve("stop"),
      providerMetadata: Promise.resolve(undefined),
    }));
    const chunks = await run();
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
    expect(textOf(chunks, "final")).toContain("<main>Hello;");
    expect(textOf(chunks, "validation-note")).toContain("Heads-up");
    expect(mocks.createArtifactVersion.mock.calls[0][0].payload.files["src/App.jsx"]).toContain("<main>Hello;");
    expect(mocks.recordModelUsage.mock.calls.at(-1)?.[0]?.usage?.inputTokens).toBe(1030);
    expect(usageMetadata().artifactValidationRepair).toMatchObject({ attempted: true, accepted: false });
  });

  it("shows the note when the repair returns no artifact", async () => {
    modelSays("draft", "critic", envelope(BROKEN_FILES), "sorry, I cannot");
    const chunks = await run();
    expect(textOf(chunks, "final")).toContain("<main>Hello;");
    expect(textOf(chunks, "validation-note")).toContain("Heads-up");
  });
});

describe("the instructions of the request", () => {
  const other = envelope({ ...GOOD_FILES, "src/App.jsx": GOOD_FILES["src/App.jsx"].replace("Hello", "Hello again") });
  const unreadable = (n: number) => `<quill-artifact>{"artifactVersion": 1, "artifact": {"type": "react-app", "payload": ${n}</quill-artifact>`;

  it.each([
    ["rewrite and validation repair", 0, [envelope(GOOD_FILES), "critique", envelope(BROKEN_FILES), envelope(GOOD_FILES)], [/Draft|draft/, /syntax|errors/i]],
    ["quality retry", 101, [envelope(GOOD_FILES), "critique", other, envelope(GOOD_FILES)], [/Draft|draft/, /Improve this artifact/]],
    ["repair", 0, [unreadable(1), "critique", unreadable(2), envelope(GOOD_FILES)], [/Draft|draft/, /artifact/]],
  ] as const)("reach every pass that writes the creation: %s", async (_name, threshold, answers, prompts) => {
    modelSays(...answers);
    await run(threshold);
    const calls = mocks.streamText.mock.calls.map(([call]) => call);
    expect(calls).toHaveLength(answers.length);
    // The second call is the critic: it writes a list of advice, not the creation.
    for (const call of [calls[0], ...calls.slice(2)]) expect(call.system).toBe("system");
    prompts.forEach((prompt, index) => expect(calls[index + 2].prompt).toMatch(prompt));
  });
});

describe("a draft that left no time for a rewrite", () => {
  it("still has its errors repaired", async () => {
    modelSays(envelope(BROKEN_FILES), envelope(GOOD_FILES));
    const text = textOf(await run(0, Date.now()), "final");
    expect(mocks.streamText).toHaveBeenCalledTimes(2);
    expect(text).toContain("</main>");
    expect(text).not.toContain("Heads-up");
  });

  it("costs no other call when nothing is wrong", async () => {
    modelSays(envelope(GOOD_FILES));
    await run(0, Date.now());
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
  });
});

describe("a Next.js project written in tags", () => {
  const project = (code: string): BuilderArtifact => ({
    artifactVersion: 1,
    type: "nextjs-bundle",
    title: "Site",
    payload: { files: { "app/page.tsx": code, "package.json": "{}\n" } },
  });
  const GOOD = project("export default function Page() {\n  return <p>Hello</p>;\n}\n");
  const BROKEN = project("export default function Page() {\n  return <p>Hello;\n}\n");
  const json = (artifact: BuilderArtifact) => `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact })}\n</quill-artifact>`;

  it("is shown and saved as JSON, while the model reads and repairs it in tags", async () => {
    const history: ModelMessage[] = [
      { role: "user", content: "Build a site" },
      // As the SDK converts them: a list of parts.
      { role: "assistant", content: [{ type: "text", text: json(GOOD) }] },
      { role: "user", content: "Say hello" },
    ];
    modelSays(toTaggedFiles(BROKEN)!, "critique", toTaggedFiles(project("export default function Page() {\n  return <b>Hello;\n}\n"))!, toTaggedFiles(GOOD)!);
    const shown = textOf(await run(0, undefined, history), "final");
    const saved = mocks.saveMessage.mock.calls[0][0].content;
    for (const text of [shown, saved]) {
      expect(text).not.toContain("<quill-file");
      expect(parseBuilderArtifact(text)).toEqual(GOOD);
    }
    const calls = mocks.streamText.mock.calls.map(([call]) => call);
    expect(JSON.stringify(calls[0].messages[1])).toContain("<quill-file path=");
    expect(calls[3].prompt).toContain('<quill-file path="app/page.tsx">\nexport default');
  });
});

describe("a page", () => {
  const page = (script: string, text = "x".repeat(400)) =>
    `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "Hello", payload: { html: `<html><body><p>${text}</p><script>${script}</script></body></html>` } } })}</quill-artifact>`;
  const BROKEN = "alert('Format d'email');";
  const GOOD = 'alert("Format d\'email");';
  const shown = (chunks: Chunk[]) => (parseBuilderArtifact(textOf(chunks, "final")) as { payload: { html: string } }).payload.html;

  it("has the syntax of its scripts repaired", async () => {
    modelSays(page(BROKEN), "critic", page(BROKEN, "y".repeat(400)), page(GOOD, "y".repeat(400)));
    const chunks = await run();
    expect(shown(chunks)).toContain(GOOD);
    expect(textOf(chunks, "validation-note")).toBe("");
    const prompt = mocks.streamText.mock.calls[3][0].prompt as string;
    expect(prompt).toContain("index.html:1");
    expect(prompt).not.toContain("<quill-changes>");
  });

  it("is not replaced by a short one", async () => {
    modelSays(page(BROKEN), "critic", page(BROKEN, "y".repeat(400)), page(GOOD, "short"));
    const chunks = await run();
    expect(shown(chunks)).toContain("y".repeat(400));
    expect(textOf(chunks, "validation-note")).toContain("index.html:1");
  });

  it("comes back to the draft when the rewrite broke a script and the repair failed", async () => {
    modelSays(page(GOOD), "critic", page(BROKEN, "y".repeat(400)), "no artifact");
    const chunks = await run();
    expect(shown(chunks)).toContain("x".repeat(400));
    expect(textOf(chunks, "validation-note")).toBe("");
  });

  it("keeps time to check the draft after the check of a repair", async () => {
    mocks.limits.length = 0;
    modelSays(page(GOOD), "critic", page(BROKEN, "y".repeat(400)), page(BROKEN, "z".repeat(400)));
    expect(shown(await run())).toContain("x".repeat(400));
    const [first, repair, draft] = mocks.limits;
    expect(mocks.limits).toHaveLength(3);
    expect(repair).toBeLessThanOrEqual(first / 2);
    expect(draft).toBeGreaterThanOrEqual(repair);
  });
});
