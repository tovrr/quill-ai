import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Providers } from "@/components/Providers";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "abc123" }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/font/google", () => ({ Inter: () => ({ variable: "inter" }), Sora: () => ({ variable: "sora" }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/** The CSP of src/proxy.ts blocks every inline script that does not carry the nonce of the request. */
function expectNonceOnEveryScript(html: string, atLeast: number) {
  const scripts = html.match(/<script[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThanOrEqual(atLeast);
  for (const script of scripts) expect(script).toContain('nonce="abc123"');
}

it("the inline script of next-themes carries the nonce", () => {
  expectNonceOnEveryScript(renderToString(<Providers nonce="abc123">page</Providers>), 1);
});

it("the root layout passes the nonce of the request to its own script and to next-themes", async () => {
  const { default: RootLayout } = await import("@/app/layout");
  const html = renderToString(await RootLayout({ children: "page" }));
  expect(html).toContain(THEME_BOOT_SCRIPT.trim().slice(0, 20));
  expectNonceOnEveryScript(html, 2);
});
