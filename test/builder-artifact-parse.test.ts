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

  it("finds a whole document when the html field is unreadable", () => {
    const artifact = parseBuilderArtifact('<quill-artifact>{"type":"page","payload":`<html><body>Hi</body></html>`}</quill-artifact>');
    expect(artifact).toMatchObject({ type: "page", payload: { html: "<html><body>Hi</body></html>" } });
  });
});
