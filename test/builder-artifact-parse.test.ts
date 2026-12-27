import { describe, expect, it } from "vitest";
import { analyzeArtifactQuality, parseBuilderArtifact } from "@/lib/builder/artifacts";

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

  it("gives nothing, so that the builder repairs it, when the files cannot be read", () => {
    const list = Object.entries(files).map(([path, content]) => ({ path, content }));
    expect(parseBuilderArtifact(wrap(envelope("nextjs-bundle", { files: list })))).toBeNull();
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
