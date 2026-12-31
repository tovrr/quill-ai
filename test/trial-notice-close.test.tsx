import type { ButtonHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// A static render has no click: the button hands over its handler.
const button = vi.hoisted(() => ({ close: () => {} }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ onClick }: ButtonHTMLAttributes<HTMLButtonElement>) => {
    button.close = onClick as unknown as () => void;
    return null;
  },
}));

import { TrialNotice } from "@/components/agent/TrialNotice";

const stored = new Map<string, string>();
const html = (kind: "ending" | "ended", userId = "u1") =>
  renderToStaticMarkup(<TrialNotice kind={kind} userId={userId} email="ana@example.com" endsAt="2027-01-11T10:00:00.000Z" />);

beforeEach(() => {
  stored.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

it("stays closed for this message and this account only", () => {
  expect(html("ending")).toContain("Your Pro trial ends on");
  button.close();
  expect([...stored.keys()]).toEqual(["nirlo_trial_notice_closed:ending:u1"]);
  expect(html("ending")).toBe("");
  expect(html("ended")).toContain("Your Pro trial has ended.");
  expect(html("ending", "u2")).toContain("Your Pro trial ends on");
});

it("is still shown, and closes without an error, when the browser refuses storage", () => {
  const refuse = () => {
    throw new Error("denied");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  expect(html("ended")).toContain("Your Pro trial has ended.");
  expect(() => button.close()).not.toThrow();
});
