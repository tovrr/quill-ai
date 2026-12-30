import type { ModelMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ streamText: vi.fn(), saveMessage: vi.fn(), createArtifactVersion: vi.fn(), recordModelUsage: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: mocks.streamText }));
vi.mock("@/lib/data/db-helpers", () => ({ saveMessage: mocks.saveMessage, createArtifactVersion: mocks.createArtifactVersion }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/chat/budget-reservations", () => ({ EXPECTED_OUTPUT_TOKENS: { fast: 1 }, releaseBudget: vi.fn() }));
vi.mock("@/lib/builder/metrics", () => ({ recordBuilderMetric: vi.fn() }));

import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { currentProject, readCreation, readImprovement, type ProjectArtifact } from "@/lib/builder/project-changes";
import { toTaggedFiles } from "@/lib/builder/tagged-files";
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
    ["no end", changes(file("src/App.jsx", NEW_APP)).replace("</quill-changes>", "")],
    ["a file after them", `${changes(file("src/App.jsx", NEW_APP))}\n${file("src/Row.jsx", "export {};\n")}`],
    ["a file with nothing left in it", changes(file("src/App.jsx", "\n"))],
    ["a name no system takes", changes(file("src/App.jsx", NEW_APP), file("src/a:b.jsx", "export {};\n"))],
    ["a space around a name", changes(file("src/App.jsx", NEW_APP), file("src/ row.jsx", "export {};\n"))],
    ["a name outside the project", changes(file("src/App.jsx", NEW_APP), file("src/../row.jsx", "export {};\n"))],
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

  it("may come in two blocks, one after the other", () => {
    const text = `${changes(file("src/App.jsx", NEW_APP))}\n${changes(file("src/Row.jsx", "export {};\n"))}`;
    expect(filesOf(text)).toEqual({ ...FILES, "src/App.jsx": NEW_APP, "src/Row.jsx": "export {};\n" });
  });
});

describe("a whole project, written where changes were expected", () => {
  const whole = (files: Record<string, string>, title = "Other") =>
    `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", title, payload: { files } } })}\n</quill-artifact>`;

  it("keeps the files it leaves out, whatever it adds", () => {
    expect(filesOf(whole({ "src/App.jsx": NEW_APP }))).toEqual({ ...FILES, "src/App.jsx": NEW_APP });
    expect(filesOf(whole({ "src/App.jsx": NEW_APP, "src/Row.jsx": "export {};\n" }))).toEqual({ ...FILES, "src/App.jsx": NEW_APP, "src/Row.jsx": "export {};\n" });
    expect(filesOf(`İ ${changes(file("src/App.jsx", NEW_APP))}`)).toEqual({ ...FILES, "src/App.jsx": NEW_APP });
    expect(filesOf(whole({ "src/App.jsx": "", "src/old.css": "h1 {}\n" }))).toEqual({ ...FILES, "src/old.css": "h1 {}\n" });
    expect(readCreation(whole({ "src/App.jsx": NEW_APP }), BASE)).toMatchObject({ title: "Other", payload: { entry: "src/main.jsx" } });
  });

  it("takes the place of the current one when the model says it is another project", () => {
    const files = { "src/main.jsx": MAIN, "src/App.jsx": NEW_APP };
    for (const tag of ["<quill-new-project />", "<quill-new-project/>", "<quill-new-project></quill-new-project>"]) {
      expect(readCreation(`${tag}\n${whole(files)}`, BASE)).toMatchObject({ title: "Other", payload: { files } });
      expect(filesOf(`${tag}\n${whole(files)}`)).toEqual(files);
    }
    const quoted = { "src/App.jsx": 'export default () => "<quill-new-project />";\n' };
    expect(filesOf(whole(quoted))).toEqual({ ...FILES, ...quoted });
  });

  it("never replaces a project in a call that asked for changes only", () => {
    const page = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<html></html>"}}}</quill-artifact>';
    expect(readImprovement(page, BASE)).toBeNull();
    expect(readImprovement(`<quill-new-project />\n${whole({ "src/App.jsx": NEW_APP })}`, BASE)?.payload.files).toEqual({ ...FILES, "src/App.jsx": NEW_APP });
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

  it("is null when a file of the last version cannot be read", () => {
    expect(currentProject([says("assistant", SAVED.replace('"files":{', '"files":{"src/a.js":5,'))])).toBeNull();
  });

  it("is never an older version than the last one", () => {
    const unreadable = SAVED.replace('"files"', '"files');
    const cut = SAVED.slice(0, -40);
    for (const last of [unreadable, cut, `<quill-artifact>\n{}\n</quill-artifact>`, toTaggedFiles(BASE)!]) {
      expect(currentProject([says("assistant", SAVED), says("user", "blue"), says("assistant", last), says("user", "red")]), last).toBeNull();
    }
  });

  it("is left to a whole new answer when the chat leaves a doubt", () => {
    const other = SAVED.replace('"title":"Tasks"', '"title":"Notes"');
    const next = says("user", "blue");
    expect(currentProject([says("assistant", other), says("user", "tasks"), says("assistant", SAVED), next])).toBeNull();
    expect(currentProject([says("assistant", page), says("user", "tasks"), says("assistant", SAVED), next])).toBeNull();
    expect(currentProject([says("assistant", SAVED), says("user", "why?"), says("assistant", "Use this:\n```jsx\nlet a;\n```"), next])).toBeNull();
    expect(currentProject([says("assistant", SAVED), says("user", "My version, make it blue:\n```jsx\nlet a;\n```")])).toBeNull();
    expect(currentProject([says("assistant", SAVED), says("user", "why?"), says("assistant", "It is a list."), next])).toEqual(BASE);
    expect(currentProject([says("assistant", SAVED), next], { target: "page" })).toBeNull();
    expect(currentProject([says("assistant", SAVED), next], { target: "react-app", open: { lastArtifactType: "react-app", lastArtifactTitle: "Tasks" } })).toEqual(BASE);
    for (const open of [{}, { lastArtifactType: "page" as const }, { lastArtifactType: "react-app" as const, lastArtifactTitle: "Notes" }]) {
      expect(currentProject([says("assistant", SAVED), next], { open })).toBeNull();
    }
  });
});

describe("the builder, asked to change a project", () => {
  const prompts = () => mocks.streamText.mock.calls.map(([call]) => `${call.system ?? ""}\n${call.prompt ?? ""}`);

  function modelSays(...texts: string[]) {
    modelEnds(...texts.map((text) => [text, "stop"] as const));
  }

  function modelEnds(...answers: (readonly [text: string, finishReason: string])[]) {
    for (const [text, finishReason] of answers) {
      mocks.streamText.mockImplementationOnce(() => ({
        textStream: (async function* () {
          yield text;
        })(),
        usage: Promise.resolve(undefined),
        finishReason: Promise.resolve(finishReason),
        providerMetadata: Promise.resolve(undefined),
      }));
    }
  }

  async function build(history: ModelMessage[] = [{ role: "user", content: "An app" }, { role: "assistant", content: [{ type: "text", text: SAVED }] }], qualityRetryThreshold = 0) {
    const stream = buildTwoPassBuilderStream({
      userInput: "Rename the title",
      requestedBuilderTarget: "auto",
      model: {} as never,
      modelId: "fake",
      provider: "google",
      modelMessages: [...history, { role: "user", content: "Rename the title" }],
      systemPrompt: "system",
      qualityRetryThreshold,
      shouldPersist: true,
      userId: "user-1",
      chatId: "chat-1",
      selectedMode: "fast",
      questionId: "question-1",
    });
    for (const reader = stream.getReader(); !(await reader.read()).done; );
    return mocks.saveMessage.mock.calls[0][0].content as string;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // An answer left over by a test must not be the first one of the next.
    mocks.streamText.mockReset();
  });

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

  it("starts again from the chat, once, when no change can be read, and never shows them", async () => {
    modelSays(changes("lost"), changes(file("src/App.jsx", NEW_APP)));
    expect(parseBuilderArtifact(await build())?.payload).toEqual({ entry: "src/main.jsx", files: { ...FILES, "src/App.jsx": NEW_APP } });
    expect(mocks.streamText).toHaveBeenCalledTimes(2);
    // The second start knows the project and the way to change it.
    expect(prompts()[1]).toContain("<quill-changes>");
    expect(JSON.stringify(mocks.streamText.mock.calls[1][0].messages)).toContain("src/old.css");
    vi.clearAllMocks();
    modelSays(changes("lost"), changes("lost for good"));
    expect(await build()).toBe(BUILD_FAILED_TEXT);
    expect(mocks.streamText).toHaveBeenCalledTimes(2);
  });

  it("does not let a call that sees only a part of the project write it again", async () => {
    const part = `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", payload: { files: { "src/App.jsx": NEW_APP } } } })}</quill-artifact>`;
    modelSays(changes(`Here it is:\n${file("src/App.jsx", NEW_APP)}`), part, part);
    expect(parseBuilderArtifact(await build())?.payload).toEqual({ entry: "src/main.jsx", files: { ...FILES, "src/App.jsx": NEW_APP } });
  });

  const saves = (files: Record<string, string>, title = "Tasks") =>
    `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", title, payload: { entry: "src/main.jsx", files } } })}\n</quill-artifact>`;

  it("reads a whole project written again with tags, whatever the names of its files", async () => {
    const files = { ...FILES, "public/_redirects": "/* /index.html 200\n" };
    const base = { ...BASE, payload: { ...BASE.payload, files } } as typeof BASE;
    const again = toTaggedFiles({ ...base, payload: { ...base.payload, files: { ...files, "src/App.jsx": NEW_APP } } } as typeof BASE)!;
    expect(readCreation(again, base)?.payload).toEqual({ entry: "src/main.jsx", files: { ...files, "src/App.jsx": NEW_APP } });
    expect(readCreation(again.slice(0, -30), base)).toBeNull();
    expect(readCreation(`<quill-new-project />\n${again}`, base)).toBeNull();
    expect(readCreation(changes(file("constructor", "")), base)?.payload).toMatchObject({ files });
  });

  it("starts from the last version, whatever the names of its files", async () => {
    const second = { ...FILES, "src/App.jsx": NEW_APP, "public/_redirects": "/* /index.html 200\n", "public/my logo.svg": "<svg/>\n" };
    const history: ModelMessage[] = [SAVED, saves(second)].flatMap((text) => [
      { role: "user", content: [{ type: "text", text: "Go on" }] },
      { role: "assistant", content: [{ type: "text", text }] },
    ]);
    modelSays(changes(file("src/Row.jsx", "export {};\n"), file("public/CNAME", "example.com\n")), "- fine", "");
    const saved = await build(history);
    expect(parseBuilderArtifact(saved)?.payload).toEqual({ entry: "src/main.jsx", files: { ...second, "src/Row.jsx": "export {};\n", "public/CNAME": "example.com\n" } });
  });

  it("ends each turn of a long chat with the project that its answers describe", async () => {
    let seed = 11;
    const next = (count: number) => (seed = (seed * 48_271) % 2_147_483_647) % count;
    const names = ["src/App.jsx", "src/old.css", "src/Row.jsx", "public/_redirects", "public/CNAME", "Dockerfile", ".env.example", "public/my logo.svg", "src/[...slug]/p.jsx", "src/İşlem.jsx", "README.md"];
    const seen = { changed: 0, whole: 0, failed: 0, undone: 0 };
    for (let chat = 0; chat < 150; chat += 1) {
      type Turn = { messages: ModelMessage[]; files: Record<string, string>; title: string; hasDoubt: boolean };
      const turns: Turn[] = [{ messages: [], files: FILES, title: "Tasks", hasDoubt: false }];
      const say = (role: "user" | "assistant", text: string) => ({ role, content: [{ type: "text", text }] }) as ModelMessage;
      turns[0].messages.push(say("user", "An app"), say("assistant", SAVED));
      for (let turn = 1; turn < 9; turn += 1) {
        const before = turns.at(-1)!;
        const messages = turns.flatMap((one) => one.messages);
        const kind = next(10);
        if (kind === 0 && turns.length > 1) {
          // The user goes back: the last turn is asked again.
          turns.pop();
          seen.undone += 1;
          continue;
        }
        if (kind <= 2) {
          const code = kind === 1 ? "" : "\n```jsx\nlet a;\n```";
          turns.push({ ...before, messages: [say("user", "Why?"), say("assistant", `So.${code}`)], hasDoubt: before.hasDoubt || code !== "" });
          continue;
        }
        const files = { ...before.files };
        const parts: string[] = [];
        const name = names[next(names.length)];
        files[name] = `// ${chat}.${turn}\n`;
        parts.push(file(name, files[name]));
        const gone = names[next(names.length)];
        if (gone !== name && gone !== "src/App.jsx" && files[gone] && next(3) === 0) {
          delete files[gone];
          parts.push(`<quill-delete path="${gone}" />`);
        }
        mocks.streamText.mockReset();
        mocks.saveMessage.mockReset();
        let after: Turn = { ...before, files, messages: [] };
        if (kind === 3) {
          modelSays(changes("lost"), "- x", changes("lost"), changes("lost"), changes("lost"));
          after = { ...before, messages: [] };
          seen.failed += 1;
        } else if (before.hasDoubt) {
          modelSays(saves(files, before.title), "- x", "");
          seen.whole += 1;
        } else if (kind === 4) {
          after = { files: { "src/main.jsx": MAIN, "src/App.jsx": `// ${chat}.${turn}\n` }, title: `Other ${turn}`, hasDoubt: true, messages: [] };
          modelSays(`<quill-new-project />\n${saves(after.files, after.title)}`, "- x", "");
          seen.whole += 1;
        } else {
          modelSays(changes(...parts), "- x", "");
          seen.changed += 1;
        }
        const saved = await build(messages);
        const context = JSON.stringify({ chat, turn, kind, before: { ...before, messages: undefined }, saved });
        expect(prompts()[0].includes("<quill-changes>"), context).toBe(!before.hasDoubt);
        if (kind === 3) expect(saved, context).toBe(BUILD_FAILED_TEXT);
        else expect(parseBuilderArtifact(saved), context).toMatchObject({ title: after.title, payload: { files: after.files } });
        if (kind !== 3) expect(Object.keys((parseBuilderArtifact(saved)?.payload as { files: object }).files).sort(), context).toEqual(Object.keys(after.files).sort());
        // A whole answer given after a code block settles the doubt, unless two projects share the chat.
        const hasOther = after.title !== "Tasks" ;
        after.hasDoubt = kind === 3 ? before.hasDoubt : hasOther;
        after.messages = [say("user", "Change it"), say("assistant", saved)];
        turns.push(after);
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(40);
  }, 60_000);

  it("loses no file unless the model asks to remove it, whatever each call answers", async () => {
    let seed = 7;
    const next = (count: number) => (seed = (seed * 48_271) % 2_147_483_647) % count;
    const whole = (files: Record<string, string>, type = "react-app") =>
      `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: { type, title: "New", payload: { files } } })}\n</quill-artifact>`;
    const BROKEN = "export default () => <h1>My tasks;\n";
    const codes = [NEW_APP, BROKEN, "", "export default () => <p>Hi</p>;\n"];
    const paths = ["src/App.jsx", "./src/App.jsx", "/src/main.jsx", "src/old.css", "src/Row.jsx", "src/my row.jsx", "../up.jsx"];
    const files = () => Object.fromEntries(Array.from({ length: 1 + next(3) }, () => [paths[next(paths.length)], codes[next(codes.length)]]));
    const tags = () => Object.entries(files()).map(([path, code]) => file(path, code));
    const remove = '<quill-delete path="src/old.css" />';
    const answers = [
      () => "",
      () => "I changed the title.",
      () => changes(),
      () => changes(...tags()),
      () => changes(...tags(), remove),
      () => changes("Here:", ...tags()),
      () => `${changes(...tags())}\n${changes(...tags())}`,
      () => tags().join("\n"),
      () => whole(files()),
      () => `<quill-new-project />\n${whole(files())}`,
      () => whole({ ...FILES, "src/App.jsx": NEW_APP }),
      () => whole(files()).replace('"files"', '"files'),
      () => `Done.\n${whole(files())}\n${changes(...tags())}`,
    ];
    const seen = { project: 0, text: 0, removed: 0 };
    for (let round = 0; round < 1_500; round += 1) {
      mocks.streamText.mockReset();
      mocks.saveMessage.mockReset();
      const said = Array.from({ length: 7 }, () => {
        const text = answers[next(answers.length)]();
        return next(4) === 0 ? text.slice(0, next(text.length + 1)) : text;
      });
      modelEnds(...said.map((text) => [text, next(12) === 0 ? "length" : "stop"] as const));
      const saved = await build(undefined, next(2) * 100);
      const calls = said.slice(0, mocks.streamText.mock.calls.length);
      const context = JSON.stringify({ round, calls, saved });
      expect(saved, context).not.toMatch(/<\/?quill-(?:changes|new-project|delete)/);
      const project = parseBuilderArtifact(saved);
      if (!project) {
        seen.text += 1;
        continue;
      }
      seen.project += 1;
      if (calls.some((text) => text.startsWith("<quill-new-project />"))) continue;
      const kept = (project.payload as { files: Record<string, string> }).files;
      const canRemove = calls.some((text) => text.includes(remove));
      for (const path of Object.keys(FILES)) {
        if (path === "src/old.css" && canRemove) {
          if (!kept[path]) seen.removed += 1;
          continue;
        }
        expect(kept[path]?.trim(), `${path} ${context}`).toBeTruthy();
      }
    }
    expect(Math.min(seen.project, seen.text, seen.removed)).toBeGreaterThan(20);
  }, 60_000);
});
