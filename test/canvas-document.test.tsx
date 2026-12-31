import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDocument } from "@/components/agent/CanvasDocument";
import { CanvasPanel, PreviewNotice } from "@/components/agent/CanvasPanel";
import { canvasSource } from "@/components/agent/canvas-utils";
import { setupScriptFile } from "@/lib/builder/canvas-files";
import { CANVAS_TAB_PAGE, CANVAS_TAB_READY, openCanvasTab, readCanvasTabPage } from "@/lib/builder/canvas-tab";

const render = (text: string) => renderToStaticMarkup(<CanvasDocument text={text} />);

describe("CanvasDocument", () => {
  it("shows links, and only web ones as links", () => {
    expect(render("See [the **site**](https://nirlo.app).")).toMatch(/<a href="https:\/\/nirlo\.app"[^>]*>the <strong[^>]*>site<\/strong><\/a>/);
    const other = render("[x](javascript:alert)");
    expect(other).not.toContain("<a");
    expect(other).toContain("x (javascript:alert)");
    expect(render("[Email us](mailto:a@b.c)")).toContain('<a href="mailto:a@b.c"');
  });

  it("keeps the whole address of a link, with its parentheses, and drops its title", () => {
    const html = render("([W](https://en.wikipedia.org/wiki/Foo_(bar)), [a](https://x.y \"title\")) end");
    expect(html).toContain('href="https://en.wikipedia.org/wiki/Foo_(bar)"');
    expect(html).toContain("W</a>, <a ");
    expect(html).toContain('href="https://x.y"');
    expect(html).toContain("a</a>) end");
  });

  it("combines bold and italic", () => {
    expect(render("***both*** then")).toMatch(/<strong[^>]*><em>both<\/em><\/strong> then/);
    expect(render("*see **this** now*")).toMatch(/<em>see <strong[^>]*>this<\/strong> now<\/em>/);
    expect(render("**a *b***")).toMatch(/<strong[^>]*>a <em>b<\/em><\/strong><\/p>/);
    expect(render("***a** b*")).toMatch(/<em><strong[^>]*>a<\/strong> b<\/em><\/p>/);
    expect(render("[a](https://x.y 't')")).toContain('href="https://x.y"');
    expect(render("**a *b* c**")).toMatch(/<strong[^>]*>a <em>b<\/em> c<\/strong>/);
  });

  it("shows bold, italic and struck text, and leaves other stars and underscores alone", () => {
    expect(render("*a b* _c_ ~~d~~ __e__")).toMatch(/<em>a b<\/em> <em>c<\/em> <del>d<\/del> <strong[^>]*>e<\/strong>/);
    expect(render("2 * 3 * 4 and snake_case_name")).toContain("2 * 3 * 4 and snake_case_name");
    expect(render("`a_b_ *c*`")).toContain(">a_b_ *c*</code>");
  });

  it("shows every heading level", () => {
    const html = render("#### Four\n###### Six");
    expect(html).toMatch(/<h4[^>]*>Four<\/h4>/);
    expect(html).toMatch(/<h6[^>]*>Six<\/h6>/);
  });

  it("indents sub-lists, with any bullet and either number style", () => {
    const html = render("- one\n  - two\n    - three\n+ four\n1) five");
    expect([...html.matchAll(/padding-left:([\d.]+)rem/g)].map((m) => m[1])).toEqual(["0.5", "1.75", "3", "0.5", "0.5"]);
    expect(html).toContain(">1.</span>");
  });

  it("shows task boxes", () => {
    const html = render("- [ ] todo\n- [x] done");
    expect(html.match(/role="checkbox"/g)).toHaveLength(2);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  });

  it("reads a code block indented in a list", () => {
    expect(render("1. Install\n   ```bash\n   npm i\n     --save\n   ```\nAfter")).toContain("<code>npm i\n  --save</code>");
  });

  it("loads images of the conversation, and only links remote ones", () => {
    expect(render("![Chart](/api/files/img-1)")).toContain('<img src="/api/files/img-1"');
    const remote = render("![Chart](https://example.com/a.png?q=1)");
    expect(remote).not.toContain("<img");
    expect(remote).toContain(">Chart</a>");
  });

  it("breaks long words instead of widening the document", () => {
    expect(render("x")).toContain("wrap-anywhere");
  });
});

describe("CanvasPanel actions", () => {
  const panel = (artifact: object, props: { canPublish?: boolean } = {}) =>
    renderToStaticMarkup(
      <CanvasPanel
        {...props}
        content={`<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact })}</quill-artifact>`}
        onClose={() => {}}
      />,
    );

  it("saves a document as Markdown and a page as HTML, not as JSON", () => {
    expect(panel({ type: "document", payload: { markdown: "# A" } })).toContain('aria-label="Download .md"');
    expect(panel({ type: "page", payload: { html: "<!doctype html><html></html>" } })).toContain('aria-label="Download .html"');
  });

  it("offers Publish only for files, where GitHub is set up", () => {
    const app = { type: "react-app", payload: { entry: "src/App.jsx", files: { "src/App.jsx": "export default () => null" } } };
    expect(panel(app)).toContain('aria-label="Export files as ZIP"');
    expect(panel(app)).not.toContain('aria-label="Publish to GitHub"');
    expect(panel(app, { canPublish: true })).toContain('aria-label="Publish to GitHub"');
    const page = { type: "page", payload: { html: "<!doctype html><html></html>" } };
    expect(panel(page, { canPublish: true })).not.toContain('aria-label="Publish to GitHub"');
  });

  it("offers Code only where there is something else to see", () => {
    expect(panel({ type: "document", payload: { markdown: "# A" } })).not.toContain(">Code<");
    expect(panel({ type: "page", payload: { html: "<!doctype html><html></html>" } })).toContain(">Code<");
  });
});

describe("what Copy and Save give", () => {
  const files = { "app/page.tsx": "export default 1;", "package.json": "{}" };

  const envelope = (artifact: object) =>
    `Here it is.\n<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact })}</quill-artifact>`;
  const page = "<!doctype html><html><body>Hi</body></html>";

  it("gives a document as Markdown, without its envelope", () => {
    const { copy, save } = canvasSource(envelope({ type: "document", payload: { markdown: "# A" } }));
    expect(copy).toBe("# A");
    expect(save).toEqual({ name: "nirlo-document.md", mime: "text/markdown", text: "# A" });
  });

  it("gives a page as HTML, without its envelope or code fence", () => {
    for (const content of [envelope({ type: "page", payload: { html: page } }), `Here:\n\`\`\`html\n${page}\n\`\`\``]) {
      const { copy, save } = canvasSource(content);
      expect(copy).toBe(page);
      expect(save).toEqual({ name: "nirlo-page.html", mime: "text/html", text: page });
    }
  });

  it("gives a project as text, each file under its path, and saves it as a ZIP", () => {
    const { copy, save } = canvasSource(envelope({ type: "nextjs-bundle", payload: { files } }));
    expect(copy).toBe("// app/page.tsx\nexport default 1;\n\n// package.json\n{}");
    expect(save).toBeNull();
  });

  it("gives an answer without an envelope as it is", () => {
    expect(canvasSource("Just text")).toMatchObject({ type: "document", copy: "Just text" });
  });

  it("names the setup script after Nirlo", () => {
    const script = setupScriptFile(files);
    expect(script.name).toBe("nirlo-nextjs-setup.ps1");
    expect(script.text).toContain("./nirlo-nextjs-app");
    expect(script.text).toContain('"path": "app/page.tsx",\n    "text": "export default 1;"');
  });
});

describe("PreviewNotice", () => {
  it("turns the wheel while building, and stops it on an error", () => {
    expect(renderToStaticMarkup(<PreviewNotice preview={{ status: "loading" }} />)).toContain("animate-spin");
    const failed = renderToStaticMarkup(<PreviewNotice preview={{ status: "error", message: "It broke" }} />);
    expect(failed).toContain("It broke");
    expect(failed).not.toContain("animate-spin");
  });
});

describe("Open in new tab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives the page to the tab it opened, and to nothing else", () => {
    const origin = "https://nirlo.app";
    const tab = { closed: false, postMessage: vi.fn() };
    let listener: (event: unknown) => void = () => {};
    vi.stubGlobal("window", {
      location: { origin },
      open: vi.fn(() => tab),
      addEventListener: (_: string, fn: typeof listener) => (listener = fn),
    });
    openCanvasTab({ html: "<p>hi</p>" });

    const ready = { type: CANVAS_TAB_READY };
    listener({ source: {}, origin, data: ready });
    listener({ source: tab, origin: "https://evil.example", data: ready });
    expect(tab.postMessage).not.toHaveBeenCalled();
    listener({ source: tab, origin, data: ready });
    expect(tab.postMessage).toHaveBeenCalledWith({ type: CANVAS_TAB_PAGE, page: { html: "<p>hi</p>" } }, origin);
  });

  it("reads only the answer of the window that opened it", () => {
    const opener = {} as Window;
    const data = { type: CANVAS_TAB_PAGE, page: { html: "x" } };
    expect(readCanvasTabPage({ source: opener, origin: "o", data }, opener, "o")).toEqual({ html: "x" });
    expect(readCanvasTabPage({ source: opener, origin: "p", data }, opener, "o")).toBeNull();
    expect(readCanvasTabPage({ source: {} as Window, origin: "o", data }, opener, "o")).toBeNull();
    expect(readCanvasTabPage({ source: null, origin: "o", data }, null, "o")).toBeNull();
  });
});
