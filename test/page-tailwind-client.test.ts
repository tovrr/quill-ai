import { afterEach, describe, expect, it, vi } from "vitest";
import { embedTailwind, savedFileText } from "@/lib/builder/page-tailwind-client";

const PAGE = '<html><head></head><body class="bg-gray-900 text-white p-4 mt-4 text-xl">Hi</body></html>';

afterEach(() => {
  vi.doUnmock("@/lib/builder/page-tailwind");
  vi.restoreAllMocks();
});

describe("embedTailwind", () => {
  it("adds the styles of a Tailwind page and leaves another page as it is", async () => {
    expect(await embedTailwind(PAGE)).toContain(".bg-gray-900 {");
    expect(await embedTailwind("<h1>Hi</h1>")).toBe("<h1>Hi</h1>");
  });

  it("still gives the page when its styles cannot be built", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.doMock("@/lib/builder/page-tailwind", () => ({ withTailwindStyles: () => Promise.reject(new Error("offline")) }));
    expect(await embedTailwind(PAGE)).toBe(PAGE);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("savedFileText", () => {
  it("puts the styles in a saved page, not in another file", async () => {
    expect(await savedFileText({ name: "page.html", mime: "text/html", text: PAGE }, undefined)).toContain(".bg-gray-900 {");
    const loaded = PAGE.replace("<head>", '<head><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config = { theme: {} };</script>');
    const saved = await savedFileText({ name: "page.html", mime: "text/html", text: loaded }, undefined);
    expect(saved).toContain(".bg-gray-900 {");
    expect(saved).not.toMatch(/<script>|<script src|cdn\.tailwindcss|tailwind\.config/);
    expect(await savedFileText({ name: "notes.md", mime: "text/markdown", text: PAGE }, undefined)).toBe(PAGE);
  });
});
