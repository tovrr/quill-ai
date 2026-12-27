import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CanvasPanel } from "@/components/agent/CanvasPanel";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";

const HTML = "<!doctype html><html><head><style>h1{color:red}</style></head><body><h1>Hi</h1></body></html>";
const FILES = { "src/App.tsx": "export default () => null", "src/main.tsx": "import './App'" };
const PAYLOADS: Record<string, unknown> = {
  page: { html: HTML },
  document: { markdown: "# Notes" },
  "react-app": { files: FILES, entry: "src/main.tsx" },
  "nextjs-bundle": { files: { ...FILES, "package.json": '{"dependencies":[1],"devDependencies":"x"}' } },
};
// What a model can put where a text is expected.
const ODD_VALUES: unknown[] = [{ text: "Title" }, { en: "A", fr: "B" }, ["a", { b: 1 }], [], 12, true, null, ""];

const wrap = (value: unknown) => `<quill-artifact>${JSON.stringify(value)}</quill-artifact>`;

function render(content: string): string {
  const message = { id: "m1", role: "assistant", parts: [{ type: "text", text: content }] };
  return [
    renderToStaticMarkup(createElement(RealMessageBubble, { message } as never)),
    renderToStaticMarkup(createElement(CanvasPanel, { content, onClose: () => {} })),
  ].join("");
}

describe("a malformed creation never stops the app", () => {
  it.each(Object.keys(PAYLOADS))("shows a %s whose title or metadata is not what it should be", (type) => {
    for (const odd of ODD_VALUES) {
      const flat = { artifactVersion: 1, type, title: odd, metadata: odd, payload: PAYLOADS[type] };
      const { artifactVersion, ...artifact } = flat;
      for (const content of [wrap(flat), wrap({ artifactVersion, artifact })]) {
        expect(() => render(content), JSON.stringify(odd)).not.toThrow();
        const parsed = parseBuilderArtifact(content);
        expect(parsed?.type).toBe(type);
        expect(["string", "undefined"]).toContain(typeof parsed?.title);
      }
    }
  });

  it("survives an odd value anywhere in the payload", () => {
    for (const [type, payload] of Object.entries(PAYLOADS)) {
      for (const odd of ODD_VALUES) {
        const broken: unknown[] = [odd, { files: odd }, { files: { "src/App.tsx": odd } }];
        for (const key of ["html", "markdown", "files", "entry", "dependencies"]) broken.push({ ...(payload as object), [key]: odd });
        for (const value of broken) {
          const content = wrap({ artifactVersion: 1, type, title: "T", payload: value });
          expect(() => render(content), content).not.toThrow();
        }
      }
    }
  });

  it("does not take a list for a project", () => {
    expect(parseBuilderArtifact(wrap({ artifactVersion: 1, type: "react-app", payload: { files: ["a", "b"] } }))).toBeNull();
  });
});
