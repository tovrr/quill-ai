import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownText } from "@/components/agent/RealMessageBubble";

const html = (text: string) => renderToStaticMarkup(<MarkdownText text={text} />);

describe("images in an answer", () => {
  it.each([
    "https://example.com/p.png?d=1",
    "http://example.com/p.png",
    "//example.com/p.png",
    "/\\example.com/p.png",
    "/api/files/../../redirect?to=x",
    "/api/files/a?d=1",
    "HTTPS://example.com/p.png",
    " https://example.com/p.png",
  ])("never loads %s by itself", (src) => {
    expect(html(`Hello\n![chart](${src})\nBye`)).not.toMatch(/<img|srcset|url\(/i);
  });

  it("links a web image, so that the person decides", () => {
    expect(html("![chart](https://example.com/p.png)")).toContain('href="https://example.com/p.png"');
  });

  it.each([
    ['![chart](https://example.com/p.png "Sales")', "chart"],
    ["![chart](https://example.com/p.png 'Sales')", "chart"],
    ["![chart [2026](https://example.com/p.png)", "chart [2026"],
    ["![](https://example.com/p.png)", "https://example.com/p.png"],
  ])("links %s as %s", (text, label) => {
    const shown = html(text);
    expect(shown).toMatch(/<a [^>]*href="https:\/\/example\.com\/p\.png"/);
    expect(shown.replace(/<[^>]+>/g, "")).toBe(label);
  });

  it("shows an image of the conversation that has a title", () => {
    expect(html('![A cat](/api/files/img-0a1b "Cat")')).toContain('<img src="/api/files/img-0a1b"');
  });

  it.each(["/api/files/img-0a1b", "data:image/png;base64,AAAA"])("shows %s", (src) => {
    expect(html(`![A cat](${src})`)).toContain(`<img src="${src}"`);
  });
});
