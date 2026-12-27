import { describe, expect, it } from "vitest";
import { withReadableText } from "@/lib/builder/page-contrast";

const SCRIPT = '<script id="nirlo-readable-text">';

describe("withReadableText", () => {
  it("adds the script at the end of the body, once", () => {
    const html = withReadableText('<html><body><script>"</body>"</script><p>İ</p></BODY></html>');
    expect(html).toMatch(/<p>İ<\/p><script id="nirlo-readable-text">[\s\S]*<\/script><\/BODY><\/html>$/);
    expect(withReadableText(html)).toBe(html);
  });

  it("adds it to a page without a body tag, and leaves an empty one", () => {
    expect(withReadableText("<p>Hi</p>").startsWith(`<p>Hi</p>${SCRIPT}`)).toBe(true);
    expect(withReadableText(" ")).toBe(" ");
  });

  it("is a script without syntax error, and does nothing where nothing can be measured", () => {
    const code = withReadableText("<p></p>").split(SCRIPT)[1].replace("</script>", "");
    const document = { createElement: () => ({ getContext: () => null }) };
    expect(() => new Function("document", code)(document)).not.toThrow();
  });
});
