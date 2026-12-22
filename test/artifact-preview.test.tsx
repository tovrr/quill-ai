import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ArtifactPreview, type ArtifactVersion } from "@/components/artifacts/ArtifactPreview";

const version: ArtifactVersion = {
  id: "v1",
  title: "Bakery",
  artifactType: "page",
  chatId: "c1",
  createdAt: "2026-12-22T10:00:00Z",
  payload: { html: "<h1>Bakery</h1>" },
};

const render = (value: ArtifactVersion | null) =>
  renderToStaticMarkup(createElement(ArtifactPreview, { version: value, onClose: () => {} }));

const rootClasses = (html: string) => html.match(/^<div class="([^"]*)"/)?.[1].split(/\s+/) ?? [];

describe("artifact preview on a phone", () => {
  it("shows the chosen artifact at every width, with a way back to the list", () => {
    const html = render(version);
    expect(rootClasses(html)).toContain("flex");
    expect(rootClasses(html)).not.toContain("hidden");
    expect(html).toContain("<iframe");
    expect(html).toContain('aria-label="Close preview"');
  });

  it("gives the way back a 44px target on touch screens", () => {
    const button = render(version).match(/<button[^>]*aria-label="Close preview"[^>]*>/)?.[0] ?? "";
    const classes = button.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? [];
    expect(classes).toEqual(expect.arrayContaining(["h-11", "w-11", "pointer-fine:h-7", "pointer-fine:w-7"]));
    expect(classes).not.toContain("h-7");
  });

  it("leaves the whole screen to the list when nothing is chosen", () => {
    expect(rootClasses(render(null))).toEqual(expect.arrayContaining(["hidden", "lg:flex"]));
  });

  it("opens the chat with the parameter that the chat page reads", () => {
    expect(render(version)).toContain('href="/agent?chat=c1"');
    expect(render({ ...version, chatId: null })).not.toContain("Open chat");
  });
});
