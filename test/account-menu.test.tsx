import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountMenu } from "@/components/layout/AccountMenu";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: vi.fn(), signOut: vi.fn() } }));
// A static render runs no effect, so the session is never read: start with it already loaded.
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  const useState = (initial: unknown) => {
    if (initial === "loading") return react.useState("authenticated");
    if (initial === null) return react.useState({ user: { id: "u", name: "Test Person", email: "test@example.com" } });
    return react.useState(initial);
  };
  return { ...react, useState };
});

const AVATAR = 'aria-label="Account menu, Test Person" aria-expanded="false"';
const EMAIL = "test@example.com</p>";

describe("AccountMenu", () => {
  it("below-lg: the avatar on small screens, the full card from lg", () => {
    const html = renderToStaticMarkup(<AccountMenu compact="below-lg" />);
    const [small, large, ...rest] = html.split('<div class="hidden lg:block">');
    expect(rest).toHaveLength(0);
    expect(small).toMatch(/^<div class="lg:hidden">/);
    expect(small).toContain(AVATAR);
    expect(small).not.toContain(EMAIL);
    expect(large).toContain(EMAIL);
    expect(large).not.toContain(AVATAR);
  });

  it("compact: the avatar only, at every size", () => {
    const html = renderToStaticMarkup(<AccountMenu compact />);
    expect(html).toContain(AVATAR);
    expect(html).not.toContain(EMAIL);
    expect(html).not.toContain("lg:");
  });

  it("by default: the full card only, at every size", () => {
    const html = renderToStaticMarkup(<AccountMenu />);
    expect(html).toContain(EMAIL);
    expect(html).not.toContain(AVATAR);
    expect(html).not.toContain("lg:");
  });
});
