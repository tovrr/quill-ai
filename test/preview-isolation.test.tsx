import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET } from "@/app/api/preview/frame/route";
import { generatePreviewHtml } from "@/lib/react-preview-html";
import { PreviewFrame } from "@/components/agent/PreviewFrame";

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );
}

describe("isolated preview of generated pages", () => {
  it("embeds the page with allow-scripts only, without srcdoc (which inherits the site's CSP)", () => {
    const markup = renderToStaticMarkup(createElement(PreviewFrame, { html: "<h1>Hi</h1>", title: "Page preview" }));
    expect(markup).toContain('sandbox="allow-scripts"');
    expect(markup).toContain('src="/api/preview/frame"');
    expect(markup).not.toMatch(/srcdoc|allow-same-origin/i);
  });

  it("serves a frame whose policy runs inline scripts but blocks the network, forms and the site's origin", () => {
    const csp = directives(GET().headers.get("content-security-policy") ?? "");
    expect(csp.get("sandbox")).toEqual(["allow-scripts"]);
    expect(csp.get("script-src")).toContain("'unsafe-inline'");
    expect(csp.get("script-src")).not.toContain("'self'");
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("connect-src")).toEqual(["'none'"]);
    expect(csp.get("form-action")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("generates a React preview whose own script has no syntax error", () => {
    const html = generatePreviewHtml({ "App.js": "export default 1" }, "App.js");
    const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const AsyncFunction = (async () => {}).constructor as new (code: string) => unknown;
    expect(script).toContain("toModuleUrl");
    // No static import or export in it, so it parses as the body of an async function.
    expect(() => new AsyncFunction(script)).not.toThrow();
  });
});
