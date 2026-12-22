import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasLayout } from "@/components/agent/CanvasLayout";

function classesOf(markup: string, slot: string): string[] {
  const match = markup.match(new RegExp(`data-slot="${slot}" class="([^"]*)"`));
  return match ? match[1].split(" ") : [];
}

const render = (canvas: string | null) =>
  renderToStaticMarkup(createElement(CanvasLayout, { messages: "messages", composer: "Send", canvas }));

describe("CanvasLayout: Send stays visible with the Canvas open", () => {
  it("below lg, the Canvas covers the messages row and never the composer row", () => {
    const markup = render("canvas");
    expect(classesOf(markup, "composer")).toContain("row-start-2");
    const canvas = classesOf(markup, "canvas");
    expect(canvas).toContain("row-start-1");
    expect(canvas).not.toContain("row-span-2");
    // An overlay is what used to hide Send.
    expect(canvas.some((name) => /(^|:)(fixed|absolute|inset-)/.test(name))).toBe(false);
  });

  it("from lg, the Canvas has a column of its own beside the chat", () => {
    const markup = render("canvas");
    expect(classesOf(markup, "composer")).toContain("col-start-1");
    expect(classesOf(markup, "canvas")).toContain("lg:col-start-2");
  });

  it("renders no Canvas area when it is closed", () => {
    expect(render(null)).not.toContain('data-slot="canvas"');
  });

  it("hides the covered messages below lg only while the Canvas is open", () => {
    expect(render("canvas")).toContain("max-lg:invisible");
    expect(render(null)).not.toContain("max-lg:invisible");
  });
});

describe("CanvasLayout: an empty chat", () => {
  const render = (home: string | null) =>
    renderToStaticMarkup(createElement(CanvasLayout, { messages: "title", composer: "Send", home, canvas: null }));

  it("centres the composer on wide screens and keeps it last on phones", () => {
    const composer = classesOf(render("suggestions"), "composer");
    expect(composer).toEqual(expect.arrayContaining(["row-start-3", "md:row-start-2"]));
    expect(classesOf(render("suggestions"), "home")).toEqual(expect.arrayContaining(["row-start-2", "md:row-start-3"]));
  });

  it("puts the composer back at the bottom once the chat has messages", () => {
    expect(classesOf(render(null), "composer")).toContain("row-start-2");
    expect(render(null)).not.toContain('data-slot="home"');
  });
});

describe("CanvasLayout: expanded Canvas and the way back to the last message", () => {
  const render = (props: { canvas?: string | null; canvasExpanded?: boolean; onJumpToLatest?: () => void }) =>
    renderToStaticMarkup(createElement(CanvasLayout, { messages: "messages", composer: "Send", canvas: "canvas", ...props }));

  it("takes the whole width without covering Send", () => {
    const markup = render({ canvasExpanded: true });
    const canvas = classesOf(markup, "canvas");
    expect(canvas).toEqual(expect.arrayContaining(["col-start-1", "row-start-1"]));
    expect(canvas).not.toContain("lg:row-span-2");
    expect(classesOf(markup, "composer")).toContain("row-start-2");
    expect(markup).not.toContain('role="separator"');
  });

  it("offers the jump only when asked, and hides it with the messages it leads to", () => {
    const onJumpToLatest = () => {};
    expect(render({ canvas: null })).not.toContain("Jump to latest");
    expect(render({ canvas: null, onJumpToLatest })).toContain('aria-label="Jump to latest"');
    expect(render({ canvasExpanded: true, onJumpToLatest })).toMatch(/<button[^>]*class="[^"]*(?<!:)invisible[^"]*"[^>]*aria-label="Jump to latest"|aria-label="Jump to latest"[^>]*class="[^"]* invisible/);
  });
});
