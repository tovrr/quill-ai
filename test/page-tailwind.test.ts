import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { parseJsLiteral } from "@/lib/builder/js-literal";
import { withPreviewBaseline } from "@/lib/builder/page-styles";
import { withTailwindStyles } from "@/lib/builder/page-tailwind";
import { TAILWIND_PREFLIGHT, TAILWIND_THEME } from "@/lib/builder/page-tailwind-css";

const BODY = '<section class="bg-gray-900 text-white py-20 px-6 md:py-32"><h1 class="text-5xl font-bold hover:text-red-500">Hi</h1></section>';
// The site's own Tailwind reads this file: "~" stands for "[", so that it does not build these classes.
const classes = (text: string) => text.replaceAll("~", "[");
const page = (head = "", body = BODY) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

describe("withTailwindStyles", () => {
  it("reads a long class attribute with an opacity in it", async () => {
    const names = Array.from({ length: 4_000 }, (_, index) => `item-${index}`).join(" ");
    const start = performance.now();
    const html = await withTailwindStyles(page("", `<p class="${names} p-4 mt-4 text-xl px-2 bg-black bg-opacity-50 hover:bg-white hover:bg-opacity-25">Hi</p>`));
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(html).toContain("bg-black/50 bg-opacity-50 hover:bg-white/25 ");
  });

  it("reads a page with a long tag and a long script", async () => {
    const tail = `<script>tailwind.config = {}${" ".repeat(60_000)}start()</script><link rel="stylesheet" ${"href=".repeat(30_000)}`;
    const start = performance.now();
    expect(await withTailwindStyles(page("", `${BODY}${tail}`))).toContain("start()</script>");
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("leaves no other Tailwind in the page, and keeps a script that does something else", async () => {
    const html = await withTailwindStyles(
      page(
        '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/tailwindcss@2/dist/tailwind.min.css">' +
          "<script defer src='https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4'></script>" +
          '<script src="https://unpkg.com/lucide@latest"></script>' +
          "<script>tailwind.config = { theme: { extend: { colors: { brand: '#a40' } } } }</script>" +
          "<script>tailwind.config = {}; document.title = 'Hi';</script>",
        `${BODY}<p class="bg-brand">Hi</p>`,
      ),
    );
    expect(html).not.toMatch(/<link|tailwindcss@|@tailwindcss|colors: \{/);
    expect(html).toContain("lucide@latest");
    expect(html).toContain("<script>window.tailwind = window.tailwind || { config: {} };tailwind.config = {}; document.title = 'Hi';</script>");
    expect(html).toContain(".bg-brand {");
  });

  it.each([
    "tailwind.config = { darkMode: 'class' }\nfunction toggle() { document.documentElement.classList.toggle('dark') }",
    "tailwind.config = { darkMode: 'class' }\nif (window.dark) { toggle() };",
    "window.tailwind.config = { theme: {} }, start({})",
    "tailwind.config.darkMode = 'class'; start();",
    "tailwind.config = { plugins: [forms({})] }",
  ])("keeps the code around a config: %s", async (code) => {
    const html = await withTailwindStyles(page(`<script src="https://cdn.tailwindcss.com?plugins=forms"></script><script>${code}</script>`));
    expect(html).toContain(`<script>window.tailwind = window.tailwind || { config: {} };${code}</script>`);
    expect(html).not.toContain("cdn.tailwindcss.com");
  });

  it.each(['type="text/javascript"', "type='module'", "type=text/babel", 'type = "module"'])("keeps a script with a quoted type working: %s", async (type) => {
    const html = await withTailwindStyles(
      page(`<script src="https://cdn.jsdelivr.net/npm/tailwindcss-cdn@3"></script><script ${type}>tailwind.config = {}; start();</script>`),
    );
    expect(html).toContain(`<script ${type}>window.tailwind = window.tailwind || { config: {} };tailwind.config = {}; start();</script>`);
    expect(html).not.toContain("tailwindcss-cdn");
  });

  it.each(["tailwind.config = {}", "\n window.tailwind.config = { darkMode: 'class', content: ['a;}'] } ;\n"])(
    "removes a script that only sets the config: %s",
    async (code) => {
      expect(await withTailwindStyles(page(`<script>${code}</script>`))).not.toContain("<script");
    },
  );

  it.each([
    '<script src="https://cdn.jsdelivr.net/npm/@tailwindplus/elements@1" type="module"></script>',
    '<link rel="canonical" href="https://example.com/tailwindcss/guide">',
    '<link rel="icon" href="tailwind.png">',
    '<link rel="stylesheet" href="/tailwind-guide.css">',
    '<script type="application/json">{"note":"tailwind.config = {}"}</script>',
  ])("leaves what only names Tailwind: %s", async (tag) => {
    expect(await withTailwindStyles(page(tag))).toContain(tag);
  });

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

  it("applies the colours a page declares as variables, next to a class it cannot read", async () => {
    for (const extra of ["", ".d { @apply not-a-class; }"]) {
      const head = `<style>:root{--brand:#a40000}</style><style type="text/tailwindcss">.c { @apply bg-brand text-white p-4; } ${extra}</style>`;
      expect(await withTailwindStyles(page(head)), extra).toMatch(/\.c \{[^}]*background-color: var\(--brand\)/);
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

  it("gives a colour to a missing name written without a shade", async () => {
    const html = await withTailwindStyles(page("", `<div class="bg-navy text-cream">${BODY}</div>`));
    expect(html).toContain(`--color-navy: ${/--color-blue-950: ([^;]+);/.exec(TAILWIND_THEME)?.[1]};`);
    expect(html).toContain(".text-cream {");
  });

  it("keeps one direction in a gradient a page's rule writes for Tailwind 3, for its from- and to- classes too", async () => {
    const own = (value: string) => `<style>.hero{background-image:linear-gradient(to right, var(--tw-gradient-stops${value}))}</style>`;
    const body = `<div class="hero from-blue-700 to-red-900">${BODY}</div>`;
    expect(await withTailwindStyles(page(own(", #92400e, #eab308"), body))).toContain(
      ".hero{--tw-gradient-position: to right; background-image:linear-gradient(var(--tw-gradient-stops, to right, #92400e, #eab308))}",
    );
    expect(await withTailwindStyles(page(own(""), body))).toContain(
      ".hero{--tw-gradient-position: to right; background-image:linear-gradient(var(--tw-gradient-stops, to right))}",
    );
  });

  it("leaves a gradient written in a class as it is", async () => {
    const names = [
      "bg-~linear-gradient(to_right,var(--tw-gradient-stops,#fff,#000))]",
      "bg-~radial-gradient(ellipse_at_top,var(--tw-gradient-stops))]",
    ].map(classes);
    const html = await withTailwindStyles(page("", `<div class="${names.join(" ")}">${BODY}</div>`));
    expect(html).toContain(`class="${names.join(" ")}"`);
    expect(html).toContain("background-image: linear-gradient(to right,var(--tw-gradient-stops,#fff,#000))");
    expect(html).toContain("background-image: radial-gradient(ellipse at top,var(--tw-gradient-stops))");
  });

  it("reads the classes that hold quotes or signs, and those a script adds", async () => {
    const names = classes("font-~'Playfair_Display'] data-~state=open]:flex ~&amp;>p]:mt-4 ~&>a]:mt-6 before:content-~'x'] bg-~url('/a.jpg')]");
    const body = `<div class="${names}">${BODY}</div><script>document.body.classList.add('bg-pink-300')</script>`;
    const html = await withTailwindStyles(page("", body));
    for (const rule of ["font-family: 'Playfair Display'", '[data-state="open"]', ">p", ">a", "--tw-content: 'x'", "url('/a.jpg')", ".bg-pink-300 {"]) {
      expect(html.replace(body, ""), rule).toContain(rule);
    }
  });

  it("knows the page's own colours and utilities behind a breakpoint, and writes its rules once", async () => {
    const head = `<style type="text/tailwindcss">
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap');
      @import "tailwindcss";
      @theme { --color-brand: #a40000; }
      @utility glow { box-shadow: 0 0 9px red; }
      .btn { @apply bg-brand px-4; }
    </style>`;
    const html = await withTailwindStyles(page(head, `<a class="btn bg-brand md:bg-brand md:glow">x</a>${BODY}`));
    for (const rule of [".bg-brand {", ".md\\:bg-brand {", ".md\\:glow {"]) expect(html, rule).toContain(rule);
    expect(html.match(/\.btn \{/g)).toHaveLength(1);
    expect(html.match(/@import [^;']*/g)).toEqual(["@import url("]);
    expect(html).toContain("<style>@import url('https://fonts.googleapis.com/");
  });

  it("draws a bare ring as Tailwind 3 did", async () => {
    const html = await withTailwindStyles(page("", `<a class="ring">x</a>${BODY}`));
    expect(html).toMatch(/\.ring \{[^}]*calc\(3px/);
    expect(html).toContain("rgb(59 130 246 / 0.5)");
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
