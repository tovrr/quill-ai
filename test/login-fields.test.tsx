import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ query: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: async () => null } }));

import { LoginForm } from "@/components/auth/LoginForm";

const render = (query: string) => {
  address.query = query;
  return renderToStaticMarkup(<LoginForm githubEnabled />);
};
const fields = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].map(([input]) =>
    ["id", "name", "type", "autoComplete"].map((name) => input.match(new RegExp(` ${name}="([^"]*)"`, "i"))?.[1]),
  );

describe("the fields of /login", () => {
  it("tell a password manager what they hold", () => {
    expect(fields(render(""))).toEqual([
      ["email", "email", "email", "username"],
      ["current-password", "password", "password", "current-password"],
    ]);
    expect(fields(render("tab=signup"))).toEqual([
      ["name", "name", "text", "name"],
      ["email", "email", "email", "username"],
      ["new-password", "password", "password", "new-password"],
    ]);
  });

  it("each have a label, and the rule of a new password is read with its field", () => {
    for (const query of ["", "tab=signup"]) {
      const html = render(query);
      for (const [id] of fields(html)) expect(html, id).toContain(`<label for="${id}"`);
    }
    expect(render("tab=signup")).toMatch(/aria-describedby="password-hint"[\s\S]*<p id="password-hint"/);
  });

  it("can be sent before anything is typed, and the button comes before Google and GitHub", () => {
    for (const query of ["", "tab=signup"]) {
      const html = render(query);
      const submit = html.match(/<button[^>]*type="submit"[^>]*>/);
      expect(submit?.[0]).not.toMatch(/ disabled=/);
      expect(submit!.index).toBeLessThan(html.indexOf("Continue with Google"));
    }
  });
});
