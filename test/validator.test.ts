import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveInside, validateGeneratedModule, validatePageScripts, VALIDATION_LIMITS } from "@/lib/tools/validator";

const marker = path.join(os.tmpdir(), `quill-validator-pwned-${process.pid}`);
afterEach(() => fs.rmSync(marker, { force: true }));

describe("resolveInside", () => {
  const base = path.join(os.tmpdir(), "quill-base");
  it("keeps ordinary and leading-slash paths inside the base", () => {
    expect(resolveInside(base, "app/page.tsx")).toBe(path.join(base, "app/page.tsx"));
    expect(resolveInside(base, "/src/a.ts")).toBe(path.join(base, "src/a.ts"));
  });
  it("refuses paths that leave the base", () => {
    for (const rel of ["../x.ts", "a/../../x.ts", "..", "", "/", "a/\0.ts", "C:/x.ts", "C:\\x.ts"]) {
      expect(resolveInside(base, rel)).toBeNull();
    }
  });
});

describe("validateGeneratedModule: safety", () => {
  it("does not run a shell command hidden in a file name", async () => {
    const name = `a.ts; touch ${marker}; #.ts`;
    await validateGeneratedModule({ [name]: "export const a: number = 1;\n" });
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("refuses a bundle with a path traversal and writes nothing", async () => {
    const escape = `../../../../../../${path.relative("/", marker)}`;
    const res = await validateGeneratedModule({ "ok.ts": "export {};\n", [escape]: "x" });
    expect(res.success).toBe(false);
    expect(res.details).toMatch(/Unsafe file path/);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("refuses input that is not a file map", async () => {
    const res = await validateGeneratedModule("--help" as unknown as Record<string, string>);
    expect(res.success).toBe(false);
    expect(res.issues?.[0].kind).toBe("path");
  });

  it("refuses too many files and oversized files", async () => {
    const many = Object.fromEntries(
      Array.from({ length: VALIDATION_LIMITS.maxFiles + 1 }, (_, i) => [`f${i}.js`, "export {};\n"]),
    );
    expect((await validateGeneratedModule(many)).issues?.[0].kind).toBe("limit");
    const big = { "a.js": "x".repeat(VALIDATION_LIMITS.maxFileBytes + 1) };
    expect((await validateGeneratedModule(big)).issues?.[0].kind).toBe("limit");
  });
});

describe("validateGeneratedModule: syntax", () => {
  it("accepts a valid React app with JSX in .js, .jsx and .tsx files", async () => {
    const res = await validateGeneratedModule({
      "package.json": '{ "name": "app", "dependencies": { "react": "^19.0.0" } }',
      "src/index.js": 'import React from "react";\nimport App from "./App";\nexport default () => <App />;\n',
      "src/App.jsx": 'import { Button } from "./components/Button";\nexport default function App() {\n  return <main><Button /></main>;\n}\n',
      "src/components/Button.tsx": "export function Button(): JSX.Element {\n  return <button type=\"button\">Go</button>;\n}\n",
    });
    expect(res).toMatchObject({ success: true, exitCode: 0, checkedFiles: 4 });
  });

  it("does not report type errors: the bundle's dependencies are not installed", async () => {
    const res = await validateGeneratedModule({ "a.ts": "import x from 'react';\nexport const a: number = 'x';\n" });
    expect(res.success).toBe(true);
  });

  it("still checks the other files of a project that has a declaration file", async () => {
    const files = { "next-env.d.ts": '/// <reference types="next" />\n', "app/page.tsx": "export default () => <p>;" };
    const { issues } = await validateGeneratedModule(files);
    expect(new Set(issues?.map((issue) => issue.file))).toEqual(new Set(["app/page.tsx"]));
  });

  it("reports a component that is exported under a name it does not have", async () => {
    const files = { "a.jsx": "const Board = () => <p />;\n\nexport default App;\n", "b.jsx": "const App = () => <p />;\nexport default App;", "c.js": "import $x from './b.jsx';\nexport default $x\n", "d.js": "export default null;\n" };
    const { issues } = await validateGeneratedModule(files);
    expect(issues?.map(({ file, message }) => [file, message])).toEqual([["a.jsx", '"App" is exported but defined nowhere in this file']]);
  });

  it("reports a syntax error in an ESM file with its place", async () => {
    const res = await validateGeneratedModule({ "src/a.mjs": "import fs from 'fs';\n\nexport const a = ;\n" });
    expect(res.success).toBe(false);
    expect(res.issues?.[0]).toMatchObject({ file: "src/a.mjs", line: 3, kind: "syntax" });
    expect(res.details).toMatch(/^src\/a\.mjs:3:\d+ TS1109/);
  });

  it("reports an unclosed JSX tag", async () => {
    const res = await validateGeneratedModule({ "app/page.tsx": "export default function Page() {\n  return <div>;\n}\n" });
    expect(res.success).toBe(false);
    expect(res.issues?.some((i) => i.kind === "syntax" && i.file === "app/page.tsx")).toBe(true);
  });

  it("reports a JavaScript syntax error", async () => {
    const res = await validateGeneratedModule({ "a.js": "function (\n" });
    expect(res.success).toBe(false);
  });

  it("reports invalid JSON", async () => {
    const res = await validateGeneratedModule({ "package.json": '{ "name": "app", }' });
    expect(res.success).toBe(false);
    expect(res.issues?.[0]).toMatchObject({ file: "package.json", kind: "json" });
  });

  it("lists at most maxIssues issues and gives the full count", async () => {
    const files = Object.fromEntries(
      Array.from({ length: VALIDATION_LIMITS.maxIssues + 10 }, (_, i) => [`src/f${i}.json`, "{ broken"]),
    );
    const res = await validateGeneratedModule(files);
    expect(res.issues).toHaveLength(VALIDATION_LIMITS.maxIssues);
    expect(res.totalIssues).toBe(VALIDATION_LIMITS.maxIssues + 10);
  });

  it("ignores files it does not parse (CSS, Markdown)", async () => {
    const res = await validateGeneratedModule({ "src/a.css": "body {", "README.md": "# x" });
    expect(res.success).toBe(true);
  });
});

describe("validateGeneratedModule: packages of a React app", () => {
  const files = {
    "src/main.jsx": 'import React from "react";\nimport { createRoot } from "react-dom/client";\nimport { v4 } from "uuid";\nimport { useDrag } from "@dnd/core";\nimport "./a.css";\nimport x from "@/lib/x";',
    "src/a.css": "",
    "src/again.js": 'import { a } from "nanoid"; import { b } from "nanoid";',
    "vite.config.js": 'import { defineConfig } from "vite";',
    "src/my types.d.ts": 'import type { X } from "x";\nexport type Y = X;',
    "src/App.test.jsx": 'import { render } from "@testing-library/react";',
  };

  it("reports, once per file, those the preview lacks", async () => {
    const { success, issues } = await validateGeneratedModule(files, true);
    expect(success).toBe(false);
    expect(issues?.map(({ file, kind, message }) => [file, kind, /"(.+)"/.exec(message)?.[1]])).toEqual([
      ["src/main.jsx", "import", "@/lib/x"],
      ["src/main.jsx", "import", "@dnd/core"],
      ["src/again.js", "import", "nanoid"],
    ]);
  });

  it("accepts from uuid only what the preview has", async () => {
    const check = async (code: string) => (await validateGeneratedModule({ "src/a.jsx": code }, true)).issues?.map(({ message }) => message);
    for (const code of ['import { v4 as id, validate } from "uuid";\nid(validate);', 'import { v1 } from "uuid";\nexport { v7 } from "uuid";\nexport const a = <b>{v1()}</b>;']) {
      expect(await check(code), code).toEqual([]);
    }
    for (const code of [
      'import { v5 } from "uuid";\nv5();',
      'import { v4, NIL as none } from "uuid";\nv4(none);',
      'import uuid from "uuid";\nuuid();',
      'import * as uuid from "uuid";\nuuid.v5();',
      'import { v4 } from "uuid";\nv4(import("uuid"));',
      'export { parse } from "uuid";',
    ]) expect(await check(code), code).toEqual(['The preview has only these names of "uuid", imported by name: v1, v4, v7, validate']);
  });

  it("leaves alone what is imported for its types only", async () => {
    const code = [
      'import type { Variants } from "framer-motion";',
      'import { type Properties } from "csstype";',
      'import { Point } from "geometry";',
      'type Css = import("csstype").Globals;',
      "export const a: [Variants?, Properties?, Point?, Css?] = [];",
    ].join("\n");
    expect((await validateGeneratedModule({ "src/a.ts": code }, true)).success).toBe(true);
    const used = 'import { motion, type Variants } from "framer-motion";\nexport const b = motion;';
    expect((await validateGeneratedModule({ "src/b.ts": used }, true)).issues).toHaveLength(1);
  });

  it("does not check those of a Next.js project, which installs them", async () => {
    expect((await validateGeneratedModule(files)).success).toBe(true);
  });
});

describe("validateGeneratedModule: a Next.js project", () => {
  const check = (files: Record<string, string>) => validateGeneratedModule({ "package.json": '{"dependencies":{"next":"^16"}}', ...files });

  it("reports an @ import without its file, and metadata in a client file", async () => {
    const { issues } = await check({
      "app/layout.tsx": '"use client";\nimport { cn } from "@/lib/utils";\nexport const metadata = { title: 1 };',
      "app/page.tsx": 'import { a } from "@/lib/a";\nimport type { B } from "@/types";\nexport default a as B;',
      "src/lib/a.ts": "export const a = 1;",
    });
    expect(issues?.map(({ file, message }) => [file, /metadata|@\/[\w/]+/.exec(message)?.[0]])).toEqual([["app/layout.tsx", "metadata"], ["app/layout.tsx", "@/lib/utils"]]);
  });

  it("reports a page that exports metadata and needs the browser, with the directive or without", async () => {
    const page = "export const metadata = { title: 1 };\n";
    for (const code of [`${page}useState(1);`, `${page}export default () => <p onScroll={f} />;`, `"use client";\n${page}useCart();`]) {
      expect((await check({ "app/page.tsx": code })).issues?.map(({ message }) => message.includes("metadata")), code).toEqual([true]);
    }
    for (const code of [page, `${page}// useState(1)`, `${page}const t = useTranslations("home");`]) expect(await check({ "app/page.tsx": code }), code).toMatchObject({ success: true });
  });

  it("does not report a page that only names a hook, in a comment or in a text", async () => {
    const page = (code: string) => `export const metadata = { title: 1 };\n${code}`;
    for (const code of [
      "export const a = 1; // not useState(0)",
      "/*\nuseEffect(() => {})\n<a onClick={f} />\n*/\nexport const a = 1;",
      "export default () => <p>{/* onClick={f} */}Call useState(0) in a component.</p>;",
      "export default () => <pre>{`const [a] = useState(0);\n<a onClick={go}>`}</pre>;",
      'import type { Variants } from "framer-motion";\nexport const a: Variants = {};',
      'export const steps = ["useEffect(", "createContext", "import \\"framer-motion\\""];',
    ]) expect(await check({ "app/page.tsx": page(code) }), code).toMatchObject({ success: true });
    for (const code of [
      "// useState(0)\nexport default () => { const [a] = React.useState<number | null>(0); return a; };",
      "export const Cart = createContext(null);",
      "export default () => <p>useState(0)<a onClick={() => go()} /></p>;",
      'import { motion } from "framer-motion";\nexport default () => <motion.p />;',
      'export { motion } from "framer-motion";',
    ]) expect((await check({ "app/page.tsx": page(code) })).issues, code).toHaveLength(1);
  });

  it("does not guess the folder of an alias of its own", async () => {
    expect(await check({ "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./code/*"]}}}', "app/page.tsx": 'import "@/x";' })).toMatchObject({ success: true });
  });
});

describe("validatePageScripts", () => {
  it("finds the quote that stops a script, with its line in the page", async () => {
    const { success, issues } = await validatePageScripts("<html>\n<script>\nlet a = 1;\nalert('Format d'email');\n</script></html>");
    expect(success).toBe(false);
    expect(issues?.[0]).toMatchObject({ file: "index.html", line: 4, kind: "syntax" });
  });

  it("accepts a good page, and does not read what is not its own JavaScript", async () => {
    const page = [
      '<script>const t = `a ${1}`; onload = () => { document.title = "l\'email"; };</script>',
      '<script type="module">await 1; export const a = 1;</script>',
      '<script type="application/ld+json">{ not js }</script>',
      '<script type="text/babel">const a = <p>;</script>',
      '<script src="https://x.test/a.js">{{</script>',
      "<!-- <script>let let;</script> -->",
    ].join("\n");
    expect(await validatePageScripts(page)).toMatchObject({ success: true });
  });

  it("accepts what a browser accepts in a classic script", async () => {
    for (const script of [
      "<script>\n<!--\nlet a = 1;\n//-->\n</script>",
      "<script><!-- hide\nlet a = 1;\n--> end\n</script>",
      '<script type="text/javascript">const code = 010 + 08; const text = "\\01";</script>',
      '<script data-when="a > b">let a = 1;</script>',
      "<script data-when = 'a > b' data-name=it's>let a = 1;</script>",
    ]) expect(await validatePageScripts(script), script).toMatchObject({ success: true, issues: [] });
  });

  it("still finds the errors around them, and runs nothing", async () => {
    for (const script of [
      "<script><!--\nalert('Format d'email');\n--></script>",
      "<script>const code = 010; alert('Format d'email');</script>",
      "<script data-when=\"a > b\">alert('Format d'email');</script>",
      '<script type="module">const code = 010;</script>',
    ]) expect((await validatePageScripts(script)).success, script).toBe(false);
    await validatePageScripts("<script><!--\nglobalThis.pageScriptRan = true;\n--></script>");
    expect(globalThis).not.toHaveProperty("pageScriptRan");
  });

  it("reads a long page quickly, whatever its tags hold", async () => {
    for (const part of ['<script a="', "<script a=", "<script ", "<script>010</script>", '= "', "= "]) {
      await validatePageScripts(part.repeat(Math.floor(VALIDATION_LIMITS.maxFileBytes / part.length)));
    }
  }, 10_000);
});

describe("validateGeneratedModule: relative imports", () => {
  it("resolves extensions, index files and .js written for .ts", async () => {
    const res = await validateGeneratedModule({
      "src/main.ts": 'import "./styles.css";\nimport { a } from "./lib";\nimport { b } from "./b.js";\nimport data from "../data.json";\nexport { a, b, data };\n',
      "src/styles.css": "body {}",
      "src/lib/index.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = 2;\n",
      "data.json": "{}",
    });
    expect(res).toMatchObject({ success: true });
  });

  it("reports an import of a file missing from the bundle", async () => {
    const res = await validateGeneratedModule({
      "app/page.tsx": 'import { Hero } from "../components/Hero";\nexport default function Page() { return <Hero />; }\n',
    });
    expect(res.success).toBe(false);
    expect(res.issues?.[0]).toMatchObject({ file: "app/page.tsx", kind: "import" });
    expect(res.issues?.[0].message).toMatch(/\.\.\/components\/Hero/);
  });

  it("reports an import that leaves the bundle, and ignores packages and aliases", async () => {
    const res = await validateGeneratedModule({
      "a.ts": 'import x from "../../etc/passwd";\nimport React from "react";\nimport y from "@/lib/y";\nexport { x, React, y };\n',
    });
    expect(res.issues).toHaveLength(1);
    expect(res.issues?.[0].message).toMatch(/leaves the bundle/);
  });
});

describe("a long script", () => {
  const long = (part: string) => `${part.repeat(Math.floor(120_000 / part.length))}a`;
  // The work itself, not the wait on a busy machine.
  let start: NodeJS.CpuUsage;
  beforeEach(async () => {
    await validateGeneratedModule({ "a.ts": "export {};" });
    start = process.cpuUsage();
  });
  const workMs = () => {
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };

  it("is read in a page", async () => {
    for (const code of [`x = (${long("a,")});`, `${long("a + ")};\nlet b = 'it's';`]) {
      const { success } = await validatePageScripts(`<script type="module">${code}</script>`, { leftMs: 5_000 });
      expect(success).toBe(!code.includes("it's"));
    }
    expect(workMs()).toBeLessThan(1_500);
  }, 6_000);

  it("is not said to take a package that it only takes types from", async () => {
    const code = `import type { Properties } from "csstype";\nexport const a: Properties = (${long("a,").slice(0, 60_000)}a);`;
    expect(await validateGeneratedModule({ "src/a.ts": code }, true, { leftMs: 5_000 })).toMatchObject({ success: true });
    expect(workMs()).toBeLessThan(1_500);
  }, 6_000);

  it("reads a module by its name, and a script with its comments", async () => {
    const files = { "a.mjs": "await b;", "b.js": "/** @param {{a: */\nconst a = b\n  * c;" };
    expect(await validateGeneratedModule(files)).toMatchObject({ success: true });
  });
});
