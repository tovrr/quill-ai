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

  it.each(["/api/files/img-0a1b", "data:image/png;base64,AAAA"])("shows %s", (src) => {
    expect(html(`![A cat](${src})`)).toContain(`<img src="${src}"`);
  });
});
