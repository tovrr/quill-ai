import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ query: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: async () => null } }));

import { LoginForm } from "@/components/auth/LoginForm";
import { readLoginFields } from "@/lib/auth/login-fields";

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

  it("are in a post form whose button is disabled in the HTML of the server", () => {
    for (const query of ["", "tab=signup"]) {
      const html = render(query);
      expect(html.match(/<form[^>]*>/)?.[0]).toContain('method="post"');
      expect(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0]).toMatch(/ disabled=/);
    }
  });

  it("come right before the e-mail button, then Google and GitHub", () => {
    for (const query of ["", "tab=signup"]) {
      const html = render(query);
      expect(html.indexOf('type="submit"')).toBeGreaterThan(html.lastIndexOf("<input"));
      expect(html.indexOf('type="submit"')).toBeLessThan(html.indexOf("Continue with Google"));
    }
  });
});

describe("the values read from the form", () => {
  const read = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [field, value] of Object.entries(values)) data.set(field, value);
    return readLoginFields(data);
  };

  it("have a clean address and name, and the password as typed", () => {
    expect(read({ email: " ana@example.com ", password: " a b c d e ", name: " Ana " })).toEqual({
      email: "ana@example.com",
      password: " a b c d e ",
      name: "Ana",
    });
  });

  it("take the start of the address as the name when there is none", () => {
    for (const name of [{}, { name: "" }, { name: "  " }] as Record<string, string>[]) {
      expect(read({ email: "ana@example.com", password: "password-1", ...name })?.name).toBe("ana");
    }
  });

  it("are null without an address or a password", () => {
    expect(read({})).toBeNull();
    expect(read({ email: "  ", password: "password-1" })).toBeNull();
    expect(read({ email: "ana@example.com" })).toBeNull();
    expect(read({ email: "ana@example.com", password: "        " })).toBeNull();
  });
});
