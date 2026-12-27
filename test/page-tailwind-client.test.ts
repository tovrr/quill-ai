import { afterEach, describe, expect, it, vi } from "vitest";
import { embedTailwind, savedFileText, styledReactPreview } from "@/lib/builder/page-tailwind-client";
import { generatePreviewHtml } from "@/lib/react-preview-html";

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
    expect(saved).not.toMatch(/<script|cdn\.tailwindcss|tailwind\.config/);
    expect(await savedFileText({ name: "notes.md", mime: "text/markdown", text: PAGE }, undefined)).toBe(PAGE);
  });
});

describe("styledReactPreview", () => {
  const APP = `export default function App() {
  const [on, setOn] = React.useState(false);
  return <main className={\`p-4 \${on ? "bg-red-500" : 'md:flex'}\`}><p className="mt-4 text-xl bg-black bg-opacity-50 bg-brand">Hi</p></main>;
}`;
  const document = async (files: Record<string, string>) => {
    const { files: styled, addStyles } = await styledReactPreview(files);
    return { styled, html: addStyles(generatePreviewHtml(styled, "src/App.jsx")) };
  };

  it("adds the CSS of the classes in the code, with the colours of the config", async () => {
    const { html } = await document({
      "src/App.jsx": APP,
      "tailwind.config.js": "/** x */\nmodule.exports = { content: ['./src/**/*.jsx'], theme: { extend: { colors: { brand: '#a40000' } } }, plugins: [require('@tailwindcss/forms')({ a: 1 })] };",
    });
    for (const rule of [".p-4 {", ".bg-red-500 {", ".md\\:flex {", ".bg-black\\/50 {", ".bg-brand {"]) expect(html).toContain(rule);
    expect(html).toContain("#a40000");
    // The project's own CSS files are added at the end of the head, between the two.
    expect(html.indexOf('id="nirlo-tailwind"')).toBeLessThan(html.indexOf("</head>"));
    expect(html.indexOf('id="nirlo-tailwind-variants"')).toBeGreaterThan(html.indexOf("<body>"));
    expect(html).toContain("body { background: #fff; color: #000; }");
  });

  it("reads a typed config", async () => {
    const config = "import type { Config } from 'tailwindcss';\nconst config: Config = { content: [], theme: { extend: { colors: { brand: 'teal' } } } };\nexport default config;";
    expect((await document({ "src/App.jsx": APP, "tailwind.config.ts": config })).html).toMatch(/\.bg-brand \{\s*background-color: teal/);
  });

  it("compiles a CSS file written for Tailwind, and leaves the others", async () => {
    const { styled, html } = await document({
      "src/App.jsx": APP,
      "src/index.css": "@tailwind base;\n@tailwind utilities;\n@layer components { .cta { @apply rounded-lg p-4; } }\nbody { margin: 3px; }",
      "src/App.css": ".own { color: red; }",
    });
    expect(styled["src/index.css"]).toBe("");
    expect(styled["src/App.css"]).toBe(".own { color: red; }");
    expect(html).toMatch(/\.cta \{[^}]*border-radius/);
    expect(html).toContain("margin: 3px");
    expect(html).not.toContain("@apply");
  });

  it("keeps the rules of a CSS file it cannot compile, and its other classes", async () => {
    const broken = {
      "an unknown class": "@tailwind base;\n.btn { padding: 7px; }\n.btn-primary { @apply btn font-bold; color: teal; }\nbody { margin: 13px; }",
      "a missing brace": "@tailwind base;\nbody { margin: 13px; }\n.btn-primary { @apply p-4; color: teal;",
      "a long file": `@tailwind base;\nbody { margin: 13px; }\n.btn-primary { @apply p-4; color: teal; }\n/*${"x".repeat(100_000)}*/`,
      "an unknown theme": "@tailwind base;\n@theme { .x { color: red } }\nbody { margin: 13px; }\n.btn-primary { @apply p-4; color: teal; }",
    };
    for (const [name, css] of Object.entries(broken)) {
      const { html } = await document({ "src/App.jsx": APP, "src/index.css": css });
      for (const rule of ["margin: 13px", "color: teal", ".bg-red-500 {", ".md\\:flex {"]) expect(html, name).toContain(rule);
      expect(html, name).not.toMatch(/@apply|@tailwind/);
    }
  });

  it("drops only the class it cannot apply, and reads braces in a text or a comment", async () => {
    const css = `@tailwind base;
/* use { here */
.q::before { content: '{'; }
.card { @apply p-4 rounded; }
.btn-primary { @apply btn font-bold hover:btn; }
.gone { @apply btn; color: teal; }`;
    const { html } = await document({ "src/App.jsx": APP, "src/index.css": css, "src/App.css": ".cta { @apply px-4 dark:nope; }" });
    expect(html).toMatch(/\.card \{[^}]*border-radius[^}]*padding/);
    expect(html).toMatch(/\.btn-primary \{[^}]*font-weight/);
    expect(html).toMatch(/\.cta \{[^}]*padding-inline/);
    expect(html).toContain("color: teal");
    expect(html).not.toContain("@apply");
  });

  it("applies a colour declared as a variable in another file, next to a class it cannot read", async () => {
    const { html } = await document({
      "src/App.jsx": APP,
      "src/theme.css": ":root { --accent: #a40000; }",
      "src/index.css": "@tailwind base;\n.c { @apply bg-accent p-4; }\n.d { @apply btn bg-accent; }",
    });
    expect(html).toMatch(/\.c \{[^}]*background-color: var\(--accent\)/);
    expect(html).toMatch(/\.d \{[^}]*background-color: var\(--accent\)/);
  });

  it("keeps the fonts a CSS file loads", async () => {
    const font = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap';
    const css = `@import url('${font}');\n@import "tailwindcss";\n@tailwind base;\nbody { margin: 13px; }`;
    const { styled, html } = await document({ "src/App.jsx": APP, "src/index.css": css });
    expect(styled["src/index.css"]).toBe(`@import url('${font}');`);
    expect(html).toContain("margin: 13px");
  });

  it("reads the config that is exported, not another object of the file", async () => {
    const colors = "theme: { extend: { colors: { brand: 'teal' } } }";
    for (const config of [`const sizes = { a: 1 };\nmodule.exports = { ${colors} };`, `const sizes = { a: 1 };\nconst config = { ${colors} };\nexport default config;`]) {
      expect((await document({ "src/App.jsx": APP, "tailwind.config.js": config })).html).toMatch(/\.bg-brand \{\s*background-color: teal/);
    }
  });

  it("leaves a project without Tailwind, or made with Bootstrap, as it is", async () => {
    const plain = { "src/App.jsx": '<p className="card">Hi</p>', "src/App.css": ".card { padding: 1px }" };
    const bootstrap = { "src/App.jsx": `import "bootstrap/dist/css/bootstrap.min.css";\n<p className="p-4 mt-4 mb-4 px-2 py-2 text-center">Hi</p>` };
    for (const files of [plain, bootstrap]) {
      const { styled, html } = await document(files);
      expect(styled).toBe(files);
      expect(html).toBe(generatePreviewHtml(files, "src/App.jsx"));
    }
  });

  it("shows the project when the styles cannot be built", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.doMock("@/lib/builder/page-tailwind", () => {
      throw new Error("no network");
    });
    const files = { "src/App.jsx": APP };
    expect((await document(files)).styled).toBe(files);
  });
});
