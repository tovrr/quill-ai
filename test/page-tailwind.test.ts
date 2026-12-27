import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { parseJsLiteral } from "@/lib/builder/js-literal";
import { withPreviewBaseline } from "@/lib/builder/page-styles";
import { withTailwindStyles } from "@/lib/builder/page-tailwind";
import { TAILWIND_PREFLIGHT, TAILWIND_THEME } from "@/lib/builder/page-tailwind-css";

const BODY = '<section class="bg-gray-900 text-white py-20 px-6 md:py-32"><h1 class="text-5xl font-bold hover:text-red-500">Hi</h1></section>';
const page = (head = "", body = BODY) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

describe("withTailwindStyles", () => {
  it("adds the CSS of the classes a Tailwind page uses, and only those", async () => {
    const html = await withTailwindStyles(page('<script src="https://cdn.tailwindcss.com"></script>'));
    for (const rule of [".bg-gray-900 {", ".text-white {", ".py-20 {", ".md\\:py-32 {", ".hover\\:text-red-500:hover {"]) {
      expect(html).toContain(rule);
    }
    expect(html).not.toContain(".bg-gray-800");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain(BODY);
  });

  it("completes the classes a page copied only in part, around its own rules", async () => {
    const own = "<style>.text-white{color:#fff} body{background:#fdfaf6} .cta{color:red}</style>";
    const html = await withTailwindStyles(page(own));
    const ownAt = html.indexOf(own);
    expect(html.indexOf(".text-5xl {")).toBeLessThan(ownAt);
    expect(html.indexOf(".md\\:py-32 {")).toBeGreaterThan(ownAt);
  });

  it("knows the colours the page declares as variables", async () => {
    const head = "<style>:root{--primary-color:#e65100;--color-accent:rgb(1,2,3);--gap:4px}</style>";
    const html = await withTailwindStyles(page(head, `<a class="bg-primary-color hover:text-accent bg-gap">x</a>${BODY}`));
    expect(html).toMatch(/\.bg-primary-color \{\s*background-color: var\(--primary-color\)/);
    expect(html).toContain("color: var(--color-accent)");
    expect(html).not.toContain(".bg-gap");
    expect(html.match(/--color-accent:/g)).toHaveLength(1);
  });

  it("reads the colours, fonts and animations of the page's config", async () => {
    const config = `<script>tailwind.config = {
      darkMode: 'class',
      theme: { extend: { // brand
        colors: { primary: '#123456', coffee: { DEFAULT: '#654321', 500: "#abcdef" } },
        keyframes: { rise: { '0%': { opacity: 0 }, '100%': { opacity: 1 } } },
        animation: { rise: 'rise 1s ease-out', },
      } },
      plugins: [],
    }</script>`;
    const body = `<div class="bg-primary text-coffee border-coffee-500 animate-rise dark:bg-black">${BODY}</div>`;
    const html = await withTailwindStyles(page(config, body));
    for (const text of ["#123456", "#654321", "#abcdef", "@keyframes rise", ".dark"]) expect(html.replace(config, ""), text).toContain(text);
  });

  it("compiles @apply, and survives a rule or a config it cannot read", async () => {
    const applied = await withTailwindStyles(page('<style type="text/tailwindcss">@layer components { .btn { @apply bg-red-500 px-4; } }</style>'));
    expect(applied).toMatch(/\.btn \{[^}]*background-color: var\(--color-red-500\)/);
    expect(applied).not.toContain("@apply");
    for (const head of [
      "<style>.btn { @apply not-a-class; }</style>",
      "<script>tailwind.config = { theme: { extend: makeTheme() } }</script>",
      "<script>tailwind.config = { theme: 12 }</script>",
    ]) {
      expect(await withTailwindStyles(page(head)), head).toContain(".bg-gray-900 {");
    }
  });

  it("writes the opacity classes of Tailwind 3 the way Tailwind 4 reads them", async () => {
    const html = await withTailwindStyles(page("", `<div class="bg-black bg-opacity-50 hover:bg-white">${BODY}</div>`));
    expect(html).toContain('class="bg-black/50 bg-opacity-50 hover:bg-white"');
    expect(html).toContain(".bg-black\\/50 {");
  });

  it("gives a colour to the names Tailwind does not have, unless the page defines them", async () => {
    const body = `<div class="bg-brown-700 md:bg-navy-800">${BODY}</div>`;
    const html = await withTailwindStyles(page("", body));
    const amber = /--color-amber-700: ([^;]+);/.exec(TAILWIND_THEME)?.[1];
    expect(html).toContain(".bg-brown-700 {");
    expect(html).toContain(`--color-brown-700: ${amber};`);
    expect(html).toContain(".md\\:bg-navy-800 {");
    expect(html).not.toContain("--color-gold-");

    const config = "<script>tailwind.config = { theme: { extend: { colors: { brown: { 700: '#5d4037' } } } } }</script>";
    const own = (await withTailwindStyles(page(config, body))).replace(config, "");
    expect(own).toContain("#5d4037");
    expect(own).not.toContain(amber);
    const variable = await withTailwindStyles(page("<style>:root{--color-brown-700:#5d4037}</style>", body));
    expect(variable).not.toContain(amber);
  });

  it("keeps one direction in a gradient the page writes for Tailwind 3", async () => {
    const head = "<style>.hero{background-image:linear-gradient(to right, var(--tw-gradient-stops, #92400e, #eab308))}</style>";
    const html = await withTailwindStyles(page(head));
    expect(html).toContain("linear-gradient(var(--tw-gradient-stops, to right, #92400e, #eab308))");
  });

  it("replaces the baseline of an unstyled page", async () => {
    const html = await withTailwindStyles(withPreviewBaseline(page()));
    expect(html).not.toContain("quill-baseline");
    expect(html).toContain("nirlo-tailwind");
  });

  it("works on a page without <head>", async () => {
    const html = await withTailwindStyles(`<!DOCTYPE html>${BODY}`);
    expect(html).toMatch(/^<!DOCTYPE html><style id="nirlo-tailwind">/);
    expect(html).toContain(".bg-gray-900 {");
  });

  it("leaves any other page as it is", async () => {
    const html = '<html><head><style>.hero{color:red}</style></head><body><h1 class="hero flex">Hi</h1></body></html>';
    expect(await withTailwindStyles(html)).toBe(html);
  });

  it("uses the CSS of the installed Tailwind (run scripts/gen-page-tailwind-css.mjs after an update)", () => {
    const file = (name: string) =>
      readFileSync(createRequire(import.meta.url).resolve(`tailwindcss/${name}`), "utf8").replace(/\/\*[\s\S]*?\*\/\s*/g, "");
    expect(TAILWIND_THEME).toBe(file("theme.css"));
    expect(TAILWIND_PREFLIGHT).toBe(file("preflight.css"));
  });
});

describe("parseJsLiteral", () => {
  it("reads plain data and stops at the end of it", () => {
    expect(parseJsLiteral("{a: 1, 'b-c': [true, null, -.5,], /* x */ d: `e`, } ; alert(1)")).toEqual({ a: 1, "b-c": [true, null, -0.5], d: "e" });
  });

  it("never runs anything", () => {
    for (const source of ["{a: alert(1)}", "{a: `${b}`}", "{a: b}", "{a: 1", "{...x}", "{a() {}}", "", "[".repeat(100)]) {
      expect(parseJsLiteral(source), source).toBeNull();
    }
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(parseJsLiteral('{"__proto__": {"polluted": true}}')).toEqual({});
  });
});
