import type { ModelMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ streamText: vi.fn(), saveMessage: vi.fn(), createArtifactVersion: vi.fn(), recordModelUsage: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: mocks.streamText }));
vi.mock("@/lib/data/db-helpers", () => ({ saveMessage: mocks.saveMessage, createArtifactVersion: mocks.createArtifactVersion }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/chat/budget-reservations", () => ({ EXPECTED_OUTPUT_TOKENS: { fast: 1 }, releaseBudget: vi.fn() }));
vi.mock("@/lib/builder/metrics", () => ({ recordBuilderMetric: vi.fn() }));

import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { currentProject, readCreation, type ProjectArtifact } from "@/lib/builder/project-changes";
import { BUILD_FAILED_TEXT } from "@/lib/chat/failed-creation";
import { buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";

const MAIN = 'import { createRoot } from "react-dom/client";\nimport App from "./App";\ncreateRoot(document.getElementById("root")).render(<App />);\n';
const FILES = { "src/main.jsx": MAIN, "src/App.jsx": "export default () => <h1>Tasks</h1>;\n", "src/old.css": "h1 { color: red }\n" };
const BASE: ProjectArtifact = { artifactVersion: 1, type: "react-app", title: "Tasks", payload: { entry: "src/main.jsx", files: FILES } };
const SAVED = `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: BASE })}\n</quill-artifact>`;
const NEW_APP = "export default () => <h1>My tasks</h1>;\n";
const file = (path: string, code: string) => `<quill-file path="${path}">\n${code}</quill-file>`;
const changes = (...parts: string[]) => `<quill-changes>\n${parts.join("\n")}\n</quill-changes>`;
const filesOf = (text: string, base: ProjectArtifact | null = BASE) =>
  (readCreation(text, base)?.payload as { files?: Record<string, string> } | undefined)?.files;

describe("the changes to a project", () => {
  it("replace, add and remove files, and leave the others as they are", () => {
    const text = changes(file("src/App.jsx", NEW_APP), '<quill-delete path="src/old.css" />', file("src/Row.jsx", "export {};\n"));
    expect(readCreation(`Done:\n${text}`, BASE)).toEqual({
      ...BASE,
      payload: { entry: "src/main.jsx", files: { "src/main.jsx": MAIN, "src/App.jsx": NEW_APP, "src/Row.jsx": "export {};\n" } },
    });
    expect(FILES["src/App.jsx"]).toContain("Tasks");
  });

  it("know a file of the project by another writing of its path", () => {
    expect(filesOf(changes(file("./src/App.jsx", NEW_APP), '<quill-delete path="/src/old.css"></quill-delete>'))).toEqual({ "src/main.jsx": MAIN, "src/App.jsx": NEW_APP });
    expect(filesOf(changes(file("/src/Row.jsx", "export {};\n")))).toEqual({ ...FILES, "src/Row.jsx": "export {};\n" });
  });

  it("can only remove files, and then find the file that starts the app", () => {
    const base = { ...BASE, payload: { entry: "src/start.jsx", files: { ...FILES, "src/start.jsx": MAIN } } };
    expect(readCreation(changes('<quill-delete path="src/start.jsx" />'), base)?.payload).toEqual({ entry: "src/main.jsx", files: FILES });
  });

  it("leave a delete tag inside the code of a file alone", () => {
    const code = 'const help = `\n<quill-delete path="src/main.jsx" />\n`;\n';
    expect(filesOf(changes(file("src/App.jsx", code)))).toEqual({ ...FILES, "src/App.jsx": code });
  });

  it.each([
    ["nothing in them", changes()],
    ["a file without its end", changes(`<quill-file path="src/App.jsx">\n${NEW_APP}`)],
    ["text before the files", changes("I changed the title.", file("src/App.jsx", NEW_APP))],
  ])("are refused with %s", (_name, text) => {
    expect(readCreation(text, BASE)).toBeNull();
  });

  it("are refused without a project", () => {
    expect(readCreation(changes(file("src/App.jsx", NEW_APP)), null)).toBeNull();
  });

  it("are read quickly in a long answer", () => {
    const text = changes(`${'<quill-delete path="a.js" />\n'.repeat(20_000)}${" ".repeat(100_000)}x`);
    const start = performance.now();
    readCreation(text, BASE);
    expect(performance.now() - start).toBeLessThan(1_500);
  });

  it("are also a whole project in which the model left files out", () => {
    const part = `<quill-artifact>\n{ "artifactVersion": 1, "artifact": { "type": "react-app", "payload": {} } }\n${file("src/App.jsx", NEW_APP)}\n</quill-artifact>`;
    expect(filesOf(part)).toEqual({ ...FILES, "src/App.jsx": NEW_APP });
    const other = part.replace("src/App.jsx", "src/Game.jsx");
    expect(filesOf(other)).toEqual({ "src/Game.jsx": NEW_APP });
  });
});

describe("the project a chat works on", () => {
  const says = (role: "user" | "assistant", text: string) => ({ role, content: [{ type: "text", text }] }) as ModelMessage;
  const page = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<html></html>"}}}</quill-artifact>';

  it("is the last creation, when it is one", () => {
    expect(currentProject([says("user", "an app"), says("assistant", SAVED), says("assistant", BUILD_FAILED_TEXT), says("user", "blue")])).toEqual(BASE);
    expect(currentProject([says("assistant", SAVED), says("assistant", page)])).toBeNull();
    expect(currentProject([says("user", SAVED)])).toBeNull();
  });
});

describe("the builder, asked to change a project", () => {
  const prompts = () => mocks.streamText.mock.calls.map(([call]) => `${call.system ?? ""}\n${call.prompt ?? ""}`);

  function modelSays(...texts: string[]) {
    for (const text of texts) {
      mocks.streamText.mockImplementationOnce(() => ({
        textStream: (async function* () {
          yield text;
        })(),
        usage: Promise.resolve(undefined),
        finishReason: Promise.resolve("stop"),
        providerMetadata: Promise.resolve(undefined),
      }));
    }
  }

  async function build(history: ModelMessage[] = [{ role: "user", content: "An app" }, { role: "assistant", content: [{ type: "text", text: SAVED }] }]) {
    const stream = buildTwoPassBuilderStream({
      userInput: "Rename the title",
      requestedBuilderTarget: "auto",
      model: {} as never,
      modelId: "fake",
      provider: "google",
      modelMessages: [...history, { role: "user", content: "Rename the title" }],
      systemPrompt: "system",
      qualityRetryThreshold: 0,
      shouldPersist: true,
      userId: "user-1",
      chatId: "chat-1",
      selectedMode: "fast",
      questionId: "question-1",
    });
    for (const reader = stream.getReader(); !(await reader.read()).done; );
    return mocks.saveMessage.mock.calls[0][0].content as string;
  }

  beforeEach(() => vi.clearAllMocks());

  it("saves the whole project, from the files the draft and the rewrite changed", async () => {
    modelSays(changes(file("src/App.jsx", NEW_APP)), "- colour", changes(file("src/old.css", "h1 { color: blue }\n")));
    const saved = await build();
    expect(parseBuilderArtifact(saved)?.payload).toEqual({ entry: "src/main.jsx", files: { ...FILES, "src/App.jsx": NEW_APP, "src/old.css": "h1 { color: blue }\n" } });
    expect(saved).not.toContain("quill-changes");
    expect(prompts()[0]).toContain("<quill-changes>");
    // The critic and the rewrite see the whole project.
    expect(prompts()[1]).toContain('<quill-file path="src/main.jsx">');
    expect(prompts()[2]).toContain('<quill-file path="src/main.jsx">');
  });

  it("asks for a whole project when there is none yet", async () => {
    modelSays(SAVED, "- fine", "");
    expect(parseBuilderArtifact(await build([]))?.payload).toEqual(BASE.payload);
    expect(prompts()[0]).not.toContain("<quill-changes>");
  });

  it("keeps the draft when the changes of the rewrite cannot be read", async () => {
    modelSays(changes(file("src/App.jsx", NEW_APP)), "- colour", changes("nothing to change"));
    expect(parseBuilderArtifact(await build())?.payload).toEqual({ entry: "src/main.jsx", files: { ...FILES, "src/App.jsx": NEW_APP } });
    expect(mocks.streamText).toHaveBeenCalledTimes(3);
  });

  it("shows the draft when the rewrite broke it and the repair did not mend it", async () => {
    const broken = changes(file("src/App.jsx", "export default () => <h1>My tasks;\n"));
    modelSays(changes(file("src/App.jsx", NEW_APP)), "- colour", broken, broken);
    const saved = await build();
    expect((parseBuilderArtifact(saved)?.payload as { files: Record<string, string> }).files["src/App.jsx"]).toBe(NEW_APP);
    expect(saved).not.toContain("Heads-up");
    expect(mocks.streamText).toHaveBeenCalledTimes(4);
  });

  it("starts again, once, when no change can be read, and never shows them", async () => {
    modelSays(changes("lost"), "- broken", changes("lost again"), changes(file("src/App.jsx", NEW_APP)));
    expect(parseBuilderArtifact(await build())?.payload).toMatchObject({ files: { "src/App.jsx": NEW_APP, "src/main.jsx": MAIN } });
    vi.clearAllMocks();
    modelSays(changes("lost"), "- broken", changes("lost again"), changes("lost for good"));
    expect(await build()).toBe(BUILD_FAILED_TEXT);
  });
});
