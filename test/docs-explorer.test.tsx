import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocsExplorer, type DocsSection } from "@/components/docs/DocsExplorer";

const sections: DocsSection[] = [
  {
    category: "Getting Started",
    color: "#EF4444",
    articles: [
      { title: "What is Quill AI?", desc: "Overview.", slug: "what-is-quill" },
      { title: "Your first task", desc: "First message.", slug: "first-task", published: true },
    ],
  },
];

describe("DocsExplorer", () => {
  it("does not link to an article that is not published", () => {
    const html = renderToStaticMarkup(<DocsExplorer sections={sections} />);
    expect(html).not.toContain('href="/docs/what-is-quill"');
    expect(html).toContain("What is Quill AI?");
    expect(html).toContain("Coming soon");
  });

  it("links to a published article", () => {
    const html = renderToStaticMarkup(<DocsExplorer sections={sections} />);
    expect(html).toContain('href="/docs/first-task"');
    expect(html).toContain("Read more");
  });
});
