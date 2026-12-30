import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { isUnreadableCreation, parseBuilderArtifact, unreadableReason, type BuilderArtifact } from "@/lib/builder/artifacts";
import { toTaggedFiles } from "@/lib/builder/tagged-files";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import { withTaggedProjects } from "@/lib/chat/two-pass-builder";

const HEADER = '{ "artifactVersion": 1, "artifact": { "type": "react-app", "title": "Tasks", "payload": { "entry": "src/main.jsx" } } }';
const MAIN = 'import { createRoot } from "react-dom/client";\nimport App from "./App";\ncreateRoot(document.getElementById("root")).render(<App />);\n';
const APP = 'export default function App() {\n  return <p title="a \\"b\\"">{`C:\\\\${1}\\n`}</p>;\n}\n';
const file = (path: string, code: string) => `<quill-file path="${path}">\n${code}</quill-file>`;
const wrap = (...parts: string[]) => `<quill-artifact>\n${parts.join("\n")}\n</quill-artifact>`;
const filesOf = (text: string) => (parseBuilderArtifact(text)?.payload as { files?: Record<string, string> } | undefined)?.files;

describe("a project written with one tag per file", () => {
  const answer = wrap(HEADER, file("src/main.jsx", MAIN), file("src/App.jsx", APP));

  it("keeps the code exactly as it was written", () => {
    expect(parseBuilderArtifact(answer)).toEqual({
      artifactVersion: 1,
      type: "react-app",
      title: "Tasks",
      payload: { entry: "src/main.jsx", files: { "src/main.jsx": MAIN, "src/App.jsx": APP } },
    });
  });

  it("is read after a sentence, inside a fence, and without its header", () => {
    expect(filesOf(`Here is your app:\n${answer}\nEnjoy!`)).toEqual({ "src/main.jsx": MAIN, "src/App.jsx": APP });
    expect(filesOf(`\`\`\`xml\n${answer}\n\`\`\``)).toEqual({ "src/main.jsx": MAIN, "src/App.jsx": APP });
    expect(parseBuilderArtifact(wrap(file("app/layout.tsx", "a"), file("app/page.tsx", "b")))?.type).toBe("nextjs-bundle");
  });

  const PAGE = file("app/page.tsx", APP);
  const next = (path: string) => wrap('{ "artifactVersion": 1, "artifact": { "type": "nextjs-bundle", "title": "Bakery", "payload": {} } }', PAGE, file(path, "x\n"));

  it.each(["public/CNAME", "public/_redirects", "public/_headers", "public/our menu.pdf", "bin/start", ".gitignore", ".env.example", "LICENSE", "app/[id]/(shop)/@modal/page.tsx"])(
    "keeps %s, also once it is saved",
    (path) => {
      const project = parseBuilderArtifact(next(path));
      expect(project).toMatchObject({ type: "nextjs-bundle", title: "Bakery", payload: { files: { "app/page.tsx": APP, [path]: "x\n" } } });
      const saved = `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact: project })}\n</quill-artifact>`;
      expect(filesOf(saved)).toEqual({ "app/page.tsx": APP, [path]: "x\n" });
      expect(filesOf(toTaggedFiles(project!)!)).toEqual({ "app/page.tsx": APP, [path]: "x\n" });
    },
  );

  it("names a file without an extension from the root of the project", () => {
    expect(filesOf(next("/public/CNAME"))).toHaveProperty(["public/CNAME"]);
    expect(filesOf(next("./public/CNAME"))).toHaveProperty(["public/CNAME"]);
  });

  it.each(["../CNAME", "public/../../CNAME", "public//CNAME", "public/", "public\\..\\CNAME", "C:\\CNAME", "C:CNAME", "public/CN*ME", "public/CNAME?", "public/a|b", "public /CNAME", "public/ CNAME", "public/a\tb"])(
    "refuses the whole project for %j",
    (path) => expect(parseBuilderArtifact(next(path))).toBeNull(),
  );

  it("keeps the last version of a file written twice", () => {
    expect(filesOf(wrap(HEADER, file("src/App.jsx", MAIN), file("src/App.jsx", APP)))).toEqual({ "src/App.jsx": APP });
  });

  it("drops a Markdown fence around the code of a file", () => {
    expect(filesOf(wrap(HEADER, file("src/App.jsx", `\`\`\`jsx\n${APP}\`\`\`\n`)))).toEqual({ "src/App.jsx": APP });
  });

  it("keeps a page inside a project, and never shows it alone", () => {
    const html = "<!DOCTYPE html>\n<html><body><div id='root'></div></body></html>\n";
    const whole = wrap(HEADER, file("public/index.html", html), file("src/App.jsx", APP));
    expect(filesOf(whole)?.["public/index.html"]).toBe(html);
    // Cut anywhere, it is nothing, or the files that are whole.
    for (let end = 0; end < whole.length; end += 1) {
      const cut = parseBuilderArtifact(whole.slice(0, end));
      if (cut) expect([cut.type, /<\/quill-file>\s*(?:<\/quill-artifact)?$/.test(whole.slice(0, end))]).toEqual(["react-app", true]);
    }
  });

  it("is read when only its very last tag is missing", () => {
    expect(filesOf(answer.replace("</quill-artifact>", ""))).toEqual({ "src/main.jsx": MAIN, "src/App.jsx": APP });
  });

  it.each([
    ["a file without its end", wrap(HEADER, `<quill-file path="src/main.jsx">\n${MAIN}`, file("src/App.jsx", APP))],
    ["code between two files", wrap(HEADER, file("src/main.jsx", MAIN), "const lost = 1;", file("src/App.jsx", APP))],
    ["a path that is not one", wrap(HEADER, file("the app", APP))],
  ])("refuses the whole project for %s", (_name, text) => {
    expect(parseBuilderArtifact(text)).toBeNull();
    expect(isUnreadableCreation(text)).toBe(true);
    expect(readSharedCreation(text)).not.toBeNull();
    expect(unreadableReason(text)).toBe("tagged_files");
  });

  it("leaves a JSON project whose code names the tag as it is", () => {
    const code = `const example = \`\n<quill-file path="a.js">\n</quill-file>\`;`;
    const json = wrap(JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", payload: { files: { "src/App.jsx": code } } } }));
    expect(filesOf(json)).toEqual({ "src/App.jsx": code });
  });

  it("reads a long answer without an end quickly", () => {
    const text = `<quill-artifact>${"\n<quill-file path=\"a.js\">".repeat(20_000)}${" ".repeat(50_000)}</quill-artifact>`;
    const start = performance.now();
    expect(parseBuilderArtifact(text)).toBeNull();
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("the projects shown to the model", () => {
  const artifact: BuilderArtifact = {
    artifactVersion: 1,
    type: "nextjs-bundle",
    title: "Tasks",
    payload: { files: { "src/main.jsx": MAIN, "src/App.jsx": APP } },
  };
  const saved = `<quill-artifact>\n${JSON.stringify({ artifactVersion: 1, artifact })}\n</quill-artifact>`;

  it("are written in the format it must use, and read back the same", () => {
    expect(parseBuilderArtifact(toTaggedFiles(artifact)!)).toEqual(artifact);
  });

  it("are written so for a React app too", () => {
    const app = { ...artifact, type: "react-app", payload: { ...artifact.payload, entry: "src/main.jsx" } } as BuilderArtifact;
    expect(parseBuilderArtifact(toTaggedFiles(app)!)).toEqual(app);
  });

  it("stay in JSON when the tags cannot carry a file", () => {
    const code = 'const end = "</quill-artifact>";\n';
    expect(toTaggedFiles({ ...artifact, payload: { files: { "src/App.jsx": code } } } as BuilderArtifact)).toBeNull();
  });

  it("changes the answers of the chat only, and keeps the note under a project", () => {
    const note = "\n\n**Heads-up:** a problem";
    const messages = [
      { role: "user", content: [{ type: "text", text: saved }] },
      { role: "assistant", content: [{ type: "text", text: saved + note }] },
      { role: "assistant", content: "Hello" },
    ] as ModelMessage[];
    const [user, assistant, other] = withTaggedProjects(messages);
    expect(user).toBe(messages[0]);
    expect(assistant.content).toEqual([{ type: "text", text: toTaggedFiles(artifact) + note }]);
    expect(other.content).toBe("Hello");
  });
});
