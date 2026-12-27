import { describe, expect, it } from "vitest";
import { analyzeArtifactQuality, isUnreadableCreation, parseBuilderArtifact, unreadableReason } from "@/lib/builder/artifacts";

const TITLE = "Landing Page with Tailwind and Animations";
const files: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { next: "^16", react: "^19", "react-dom": "^19" } }, null, 2),
  "next.config.ts": "export default {};\n",
  "tsconfig.json": "{}\n",
  "app/globals.css": "body { margin: 0; }\n",
  "app/layout.tsx":
    'export default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        {children}\n      </body>\n    </html>\n  );\n}\n',
  "app/page.tsx": "export default function Page() {\n  return <h1>It's here</h1>;\n}\n",
};

const envelope = (type: string, payload: unknown = { files }) =>
  JSON.stringify({ artifactVersion: 1, artifact: { type, title: TITLE, payload } });
const wrap = (json: string) => `<quill-artifact>\n${json}\n</quill-artifact>`;

function expectWholeProject(content: string) {
  const artifact = parseBuilderArtifact(content);
  expect(artifact).toMatchObject({ type: "nextjs-bundle", title: TITLE });
  expect((artifact?.payload as { files: unknown }).files).toEqual(files);
  expect(analyzeArtifactQuality(artifact!).score).toBe(100);
}

describe("a Next.js project is never shown as a page made of its layout file", () => {
  it.each([
    ["valid JSON", envelope("nextjs-bundle")],
    ["the type page on a project", envelope("page")],
    ["an unknown type", envelope("nextjs")],
    ["an invalid escape", envelope("nextjs-bundle").replace("It's", "It\\'s")],
    ["raw line breaks in a file", envelope("nextjs-bundle").replace("export default {};\\n", "export default {};\n")],
    ["a trailing comma", envelope("nextjs-bundle").replace(/}}}$/, ",}}}")],
    ["a missing closing brace", envelope("nextjs-bundle").replace(/}}}$/, "}}")],
    ["an extra closing brace", `${envelope("nextjs-bundle")}}`],
    ["an unescaped quote in a file", envelope("nextjs-bundle").replace('lang=\\"en\\"', 'lang="en"')],
  ])("%s", (_name, json) => expectWholeProject(wrap(json)));

  const SLIP = envelope("nextjs-bundle").replace("It's", "It\\'s");
  const UNQUOTED = envelope("nextjs-bundle").replace('lang=\\"en\\"', 'lang="en"');
  it.each([
    ["a fence inside the tag", (json: string) => wrap(`\`\`\`json\n${json}\n\`\`\``)],
    ["a fence without the tag", (json: string) => `Here it is:\n\`\`\`json\n${json}\n\`\`\`\nEnjoy.`],
    ["a sentence inside the tag", (json: string) => wrap(`${json}\nYour project is ready.`)],
    ["a sentence after the tag", (json: string) => `${wrap(json)}\nYour project is ready.`],
    ["no tag, then a sentence", (json: string) => `${json}\nYour project is ready.`],
  ])("keeps every file with %s", (_name, around) => {
    for (const json of [envelope("nextjs-bundle"), SLIP, UNQUOTED]) expectWholeProject(around(json));
  });

  it("keeps the other fields apart from the last file", () => {
    const app = { "src/main.tsx": "import './App'", "src/App.tsx": "export default () => <p a='1'>x</p>" };
    const json = envelope("react-app", { files: app, entry: "src/main.tsx" }).replace("a='1'", 'a="1"');
    expect((parseBuilderArtifact(wrap(json))?.payload as { files: unknown }).files).toEqual({ ...app, "src/App.tsx": app["src/App.tsx"].replaceAll("'", '"') });
  });

  it("never shows a project without one of its files", () => {
    const whole = wrap(UNQUOTED);
    for (let end = 1; end <= whole.length; end += 1) {
      const artifact = parseBuilderArtifact(whole.slice(0, end));
      if (artifact) expect((artifact.payload as { files: unknown }).files).toEqual(files);
    }
    expect(parseBuilderArtifact(wrap(UNQUOTED.replace('"app/page.tsx":"', '"app/page.tsx":')))).toBeNull();
  });

  const withFile = (path: string, text = "node_modules") =>
    envelope("nextjs-bundle", { files: { ...files, [path]: text } }).replace('lang=\\"en\\"', 'lang="en"');
  const names = [".gitignore", ".env.example", "Dockerfile", "prisma/schema.prisma", "public/robots.txt", "app/[...slug]/page.tsx", "my file"];

  it.each(names)("never loses or merges the file %s", (path) => {
    const first = envelope("nextjs-bundle", { files: { [path]: "node_modules", ...files } }).replace('lang=\\"en\\"', 'lang="en"');
    const { "app/page.tsx": page, ...others } = files;
    const middle = envelope("nextjs-bundle", { files: { ...others, [path]: "node_modules", "app/page.tsx": page } }).replace('lang=\\"en\\"', 'lang="en"');
    for (const json of [withFile(path), first, middle]) {
      for (const content of [wrap(json), json, wrap(`${json}\nDone.`), `${json}\nDone.`]) {
        const artifact = parseBuilderArtifact(content);
        // A name that does not look like a file: nothing, rather than a wrong project.
        if (path === "my file" && !artifact) continue;
        expect((artifact?.payload as { files: unknown }).files).toEqual({ ...files, [path]: "node_modules" });
      }
    }
  });

  it.each([
    ["an unknown field after the files", UNQUOTED.replace(/}}}}$/, '},"description":"foo"}}}')],
    ["an unknown object after the files", UNQUOTED.replace(/}}}}$/, '},"scripts":{"dev":"next dev","chart.js":"4"}}}}')],
    ["an unknown field after the payload", UNQUOTED.replace(/}}}}$/, '}},"description":"foo"}}')],
    ["an unknown field inside the files", UNQUOTED.replace(/}}}}$/, ',"description":"foo"}}}}')],
    ["a sentence with a quote and a brace", `${UNQUOTED}\nUse {"dev":"next dev"} to start.`],
    ["a sentence with several braces", `${UNQUOTED}\nUse {"a":{"b":{"c":{"dev":"next dev"}}}}`],
    ["a brace missing before a sentence", `${UNQUOTED.slice(0, -1)}\nUse {"dev":"next dev"}`],
    ["a brace missing before a sentence with several", `${UNQUOTED.slice(0, -1)}\nUse {"a":{"b":{"c":{"dev":"next dev"}}}}`],
    ["a quote missing between two files", UNQUOTED.replace('","app/page.tsx"', ',"app/page.tsx"')],
    ["a comma missing between two files", UNQUOTED.replace('","app/page.tsx"', '" "app/page.tsx"')],
    ["code that looks like the end", UNQUOTED.replace("<body>", '<body style={{a:{b:"c"}}}>')],
    ["code that looks like a field", UNQUOTED.replace("<body>", '<body style={{a:{b:"c"},"d":1}}>')],
  ])("is read whole or not at all with %s", (_name, json) => {
    for (const content of [wrap(json), json, `\`\`\`json\n${json}\n\`\`\``, wrap(`\`\`\`json\n${json}\n\`\`\``), `${wrap(json)}\nDone.`]) {
      const artifact = parseBuilderArtifact(content);
      if (artifact) {
        const read = (artifact.payload as { files: Record<string, string> }).files;
        const layout = read["app/layout.tsx"].replace(/<body style=.*>/, "<body>");
        expect({ ...read, "app/layout.tsx": layout }).toEqual(files);
      }
    }
  });

  it("never loses or merges a file, wherever one character is wrong", () => {
    const all = { ...files, ".gitignore": "node_modules", Dockerfile: "FROM node" };
    const json = envelope("nextjs-bundle", { files: all, entry: "app/page.tsx" });
    const wrong: string[] = [];
    let read = 0;
    for (const source of [json, json.replace('lang=\\"en\\"', 'lang="en"')]) {
      for (let at = 0; at < source.length; at += 1) {
        for (const slip of ["", '"', "}", "{", ",", "\\"]) {
          const text = source.slice(0, at) + slip + source.slice(slip ? at : at + 1);
          const artifact = parseBuilderArtifact(wrap(text));
          if (!artifact) continue;
          read += 1;
          const found = (artifact.payload as { files?: Record<string, string> }).files ?? {};
          const changed = Object.entries(found).filter(([path, code]) => all[path as keyof typeof all] !== code);
          // The slip itself may be in one name or in one file.
          if (Object.keys(found).length !== Object.keys(all).length || changed.length > 1) wrong.push(text.slice(Math.max(0, at - 20), at + 20));
        }
      }
    }
    expect(read).toBeGreaterThan(1000);
    expect(wrong).toEqual([]);
  });

  it("reads the files when an unknown field follows them", () => {
    expectWholeProject(wrap(UNQUOTED.replace(/}}}}$/, '},"description":"foo"}}}')));
  });

  it("ignores an empty tag before the project", () => {
    expectWholeProject(`<quill-artifact></quill-artifact>\n${UNQUOTED}`);
  });

  it("gives nothing, so that the builder repairs it, when one file cannot be read", () => {
    for (const value of [12, null, ["a"], { html: "x" }, { content: 3 }]) {
      expect(parseBuilderArtifact(wrap(envelope("nextjs-bundle", { files: { ...files, "app/page.tsx": value } })))).toBeNull();
    }
  });

  // The forms the real model gave on nirlo.app on 27/12/2026, three projects out of three.
  describe("files written as objects", () => {
    const parsed = (path: string) => JSON.parse(files[path]) as unknown;
    const asObjects = { ...files, "package.json": parsed("package.json"), "tsconfig.json": { compilerOptions: { strict: true } } };
    const expected = { ...files, "tsconfig.json": '{\n  "compilerOptions": {\n    "strict": true\n  }\n}' };
    const read = (content: string) => (parseBuilderArtifact(content)?.payload as { files?: unknown } | undefined)?.files;

    it("reads package.json and tsconfig.json given as JSON, with a backslash before a space elsewhere", () => {
      const json = envelope("nextjs-bundle", { files: asObjects }).replace("RootLayout({ children", "RootLayout({\\ children");
      expect(read(wrap(json))).toEqual(expected);
    });

    it("reads them in a json fence without the opening tag, and with nothing around but a stray token", () => {
      const json = envelope("nextjs-bundle", { files: asObjects });
      expect(read(`\`\`\`json\n${json}\n\`\`\`\n</quill-artifact>`)).toEqual(expected);
      expect(read(`${json}\n<ctrl63>`)).toEqual(expected);
    });

    it("reads a file wrapped in an object, whose content can be an object too, and a list of files", () => {
      const wrapped = Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { content }]));
      expectWholeProject(wrap(envelope("nextjs-bundle", { files: wrapped })));
      expect(read(wrap(envelope("nextjs-bundle", { files: { ...wrapped, "tsconfig.json": { content: asObjects["tsconfig.json"] } } })))).toEqual(expected);
      expectWholeProject(wrap(envelope("nextjs-bundle", { files: Object.entries(files).map(([path, content]) => ({ path, content })) })));
    });

    it("never shows such a project without one of its files while it streams in", () => {
      for (const whole of [wrap(envelope("nextjs-bundle", { files: asObjects })), envelope("nextjs-bundle", { files: asObjects })]) {
        for (let end = 1; end < whole.length - 18; end += 1) {
          const got = read(whole.slice(0, end)) as object | undefined;
          expect(got === undefined || Object.keys(got).length === Object.keys(files).length, String(end)).toBe(true);
        }
      }
    });
  });

  it("never turns into a page while the answer streams in", () => {
    const content = wrap(envelope("nextjs-bundle"));
    for (let end = 1; end <= content.length; end += 1) {
      expect(parseBuilderArtifact(content.slice(0, end))?.type).not.toBe("page");
    }
  });
});

describe("a page is still read", () => {
  const html = '<!DOCTYPE html>\n<html lang="en"><body><h1>Hi</h1><script>const files = {"a/b.js": "x"};</script></body></html>';

  it.each([
    ["valid JSON", envelope("page", { html })],
    ["an invalid escape", envelope("page", { html }).replace("Hi", "Hi\\'")],
    ["a missing closing brace", envelope("page", { html }).replace(/}}}$/, "}")],
  ])("%s", (name, json) => {
    const artifact = parseBuilderArtifact(wrap(json));
    expect(artifact).toMatchObject({ type: "page", title: TITLE });
    expect((artifact?.payload as { html: string }).html).toBe(name === "an invalid escape" ? html.replace("Hi", "Hi'") : html);
  });

  it("reads a page that talks about files, even when its html field is unreadable", () => {
    const text = '<html><body><pre>"files": {"src/a.ts": "x"}</pre></body></html>';
    expect(parseBuilderArtifact(`<quill-artifact>{"type":"page","payload":\`${text}\`}</quill-artifact>`)).toMatchObject({ payload: { html: text } });
  });

  it("finds a whole document when the html field is unreadable", () => {
    const artifact = parseBuilderArtifact('<quill-artifact>{"type":"page","payload":`<html><body>Hi</body></html>`}</quill-artifact>');
    expect(artifact).toMatchObject({ type: "page", payload: { html: "<html><body>Hi</body></html>" } });
  });
});

describe("a JSON file written as an object", () => {
  const read = (value: unknown, list = false, path = "data/home.json") => {
    const all = list ? [...Object.entries(files).map(([path, content]) => ({ path, content })), value] : { ...files, [path]: value };
    const payload = parseBuilderArtifact(wrap(envelope("nextjs-bundle", { files: all })))?.payload as { files: Record<string, string> };
    return payload.files[path];
  };

  const inner = { a: 1 };
  const text = '{"a":1}';
  it.each<[string, Record<string, unknown>]>([
    ["data", { name: "Home", content: "Hello" }],
    ["data", { name: "Home", content: text }],
    ["data", { type: "hero", content: ["a", "b"] }],
    ["data", { type: "hero", content: inner }],
    ["data", { type: "json", content: "Hello" }],
    ["data", { content: "Hello" }],
    ["data", { code: "BE", name: "Belgium" }],
    ["wrapper", { content: text }],
    ["wrapper", { content: inner }],
    ["wrapper", { language: "json", content: text }],
    ["wrapper", { path: "data/home.json", encoding: "utf-8", content: text }],
    ["wrapper", { type: "json", content: text }],
    ["wrapper", { type: "file", content: inner }],
    ["wrapper", { name: "home.json", type: "text", content: text }],
  ])("%s: %j", (kind, value) => expect(JSON.parse(read(value))).toEqual(kind === "wrapper" ? inner : value));

  it.each(["package.json", "tsconfig.json"])("always takes the wrapper of %s off", (path) => {
    const manifest = { name: "x", dependencies: { next: "^16" } };
    for (const wrapper of [{ type: "json" }, { type: "file" }, { name: "Manifest", type: "config" }, {}]) {
      expect(JSON.parse(read({ ...wrapper, content: JSON.stringify(manifest) }, false, path))).toEqual(manifest);
      expect(JSON.parse(read({ ...wrapper, content: manifest }, false, path))).toEqual(manifest);
    }
    expect(JSON.parse(read({ ...manifest, type: "module" }, false, path))).toEqual({ ...manifest, type: "module" });
  });

  it("takes it off a list of files too", () => {
    expect(JSON.parse(read({ name: "data/home.json", type: "json", content: '{"a":1}' }, true))).toEqual({ a: 1 });
  });
});

describe("unreadableReason", () => {
  it.each([
    ["Hello", "no_creation"],
    [wrap(envelope("nextjs-bundle", { files: { ...files, "app/page.tsx": 12 } })), "file_not_text"],
    [wrap(envelope("nextjs-bundle", { html: "<p>secret</p>" })), "payload_refused"],
    [wrap('{"artifactVersion":1,"artifact":{"type":"page"}}'), "no_payload"],
    [wrap('{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<p class="secret">"}}}'), "json_quote_or_comma"],
    ['<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<p>secret', "json_cut"],
  ])("%s gives %s, without its text", (content, reason) => expect(unreadableReason(content)).toBe(reason));
});

describe("isUnreadableCreation", () => {
  it("knows a creation that cannot be read, not a readable one nor a text about the format", () => {
    const broken = envelope("nextjs-bundle", { files: { ...files, "app/page.tsx": 12 } });
    for (const content of [wrap(broken), broken, `\`\`\`json\n${broken}\n\`\`\``]) expect(isUnreadableCreation(content)).toBe(true);
    for (const gap of ["\n\n", " "]) expect(isUnreadableCreation(`Here is your app:${gap}${wrap(broken)}`)).toBe(true);
    expect(isUnreadableCreation(`Here is your app: ${broken}`)).toBe(true);
    const example = '<quill-artifact>{ "artifactVersion": 1, "artifact": { "type": "page", ... } }</quill-artifact>';
    expect(isUnreadableCreation(`Nirlo uses this format:\n${example}\nThe type says what it is.`)).toBe(false);
    expect(isUnreadableCreation(`Nirlo uses { "artifactVersion": 1, ... }. ${"The type says what it is. ".repeat(20)}`)).toBe(false);
    for (const content of [wrap(envelope("nextjs-bundle")), "Hello", "Nirlo writes <quill-artifact> around a creation.", `Here is your app:\n${wrap(envelope("nextjs-bundle"))}`]) {
      expect(isUnreadableCreation(content)).toBe(false);
    }
  });
});
