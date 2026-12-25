import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { Providers } from "@/components/Providers";

// The CSP of src/proxy.ts blocks every inline script that does not carry the nonce of the request.
it("the inline script of next-themes carries the nonce", () => {
  const html = renderToString(<Providers nonce="abc123">page</Providers>);
  const scripts = html.match(/<script[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(script).toContain('nonce="abc123"');
});
