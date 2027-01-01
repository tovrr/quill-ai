import { describe, expect, it } from "vitest";
import type { BuilderArtifact } from "@/lib/builder/artifacts";
import { completeCreation, completeNextProject, isClientFile } from "@/lib/builder/next-project";

const pkg = (dependencies: object, devDependencies?: object) => JSON.stringify({ dependencies: { next: "^14.2.0", react: "^18", ...dependencies }, devDependencies });
const packagesOf = (files: Record<string, string>) => {
  const { dependencies, devDependencies } = JSON.parse(files["package.json"]);
  return { ...dependencies, ...devDependencies };
};
const PAGE = "export default function Page() {\n  return <main className=\"p-4\">Hello</main>;\n}\n";

describe("isClientFile", () => {
  it("reads past the comments, however many", () => {
    expect(isClientFile('// a\n/* b */\n\n"use client";')).toBe(true);
    for (const code of ["", "  ", "// a", "/* open", 'const a = "use client";', `${"/**/\n".repeat(200_000)}x`]) expect(isClientFile(code)).toBe(false);
  }, 2_000);
});

describe("completeNextProject", () => {
  it("reads a project of the largest size", () => {
    const fill = (start: string, filler: string) => start + filler.repeat(Math.ceil(2_000_000 / filler.length));
    const texts = [fill("from", " "), fill("import(", " "), fill("", "from "), fill("", "import a "), fill("useState", " "), fill("export", " "), fill("", "/* a */\n"), fill("@import", " "), fill("", "// "), fill("", "\t")];
    for (const text of texts) {
      const files = { "package.json": pkg({}), "app/page.jsx": text, "app/globals.css": text };
      expect(completeNextProject(files)["app/globals.css"]).toBe(text);
    }
  }, 5_000);

  it("adds the packages of every form of import", () => {
    const code = 'import clsx from "clsx";\nimport "zod";\nconst a = import("recharts");\nconst b = import( "uuid" );\nexport { x } from\n  "zustand";';
    expect(Object.keys(packagesOf(completeNextProject({ "package.json": pkg({}), "app/page.jsx": code })))).toEqual(expect.arrayContaining(["clsx", "zod", "recharts", "uuid", "zustand"]));
  });

  it("gives Tailwind its settings, and only once", () => {
    const files = completeNextProject({ "package.json": pkg({}), "app/globals.css": "@tailwind base;\n@tailwind utilities;", "app/page.tsx": PAGE });
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["postcss.config.mjs", "tailwind.config.mjs", ".npmrc"]));
    expect(packagesOf(files)).toMatchObject({ tailwindcss: "^3.4.17", postcss: "^8.4.49", autoprefixer: "^10.4.20", typescript: "^5", "@types/react": "^18" });
    expect(completeNextProject(files)).toBe(files);
  });

  it("knows Tailwind 4 by its import, and corrects a version that does not match", () => {
    const four = completeNextProject({ "package.json": pkg({}), "app/globals.css": '@import "tailwindcss";', "app/page.jsx": PAGE });
    expect(four["postcss.config.mjs"]).toContain("@tailwindcss/postcss");
    expect(four["tailwind.config.mjs"]).toBeUndefined();
    const three = completeNextProject({ "package.json": pkg({}, { tailwindcss: "latest" }), "app/globals.css": "@tailwind base;", "app/page.jsx": PAGE });
    expect(packagesOf(three).tailwindcss).toBe("^3.4.17");
  });

  it("adds the directives after the imports of the stylesheet", () => {
    const files = completeNextProject({ "package.json": pkg({ tailwindcss: "^3" }), "app/globals.css": "@import url('https://x.test/a;b');\nbody { margin: 0 }", "app/page.jsx": PAGE });
    expect(files["app/globals.css"]).toMatch(/^@import url\('https:\/\/x\.test\/a;b'\);\n@tailwind base;[\s\S]*body \{ margin: 0 \}$/);
  });

  it("leaves a project without Tailwind, or with settings of its own, as it is", () => {
    const plain = completeNextProject({ "package.json": pkg({}), "app/page.jsx": PAGE, "app/globals.css": "main { margin: 0 }" });
    expect(Object.keys(plain)).toEqual(["package.json", "app/page.jsx", "app/globals.css", ".npmrc"]);
    const own = { "package.json": pkg({ tailwindcss: "^3.1.0" }), "app/page.jsx": PAGE, "app/globals.css": "@tailwind base;", "tailwind.config.js": "a", "postcss.config.js": "b", ".npmrc": "c" };
    expect(completeNextProject(own)).toBe(own);
  });

  it("installs the autoprefixer that the project's own settings name", () => {
    const own = { "package.json": pkg({ tailwindcss: "^3.1.0" }), "app/globals.css": "@tailwind base;", "tailwind.config.js": "a", "postcss.config.js": "module.exports = { plugins: { tailwindcss: {}, autoprefixer: {} } }" };
    expect(packagesOf(completeNextProject(own))).toMatchObject({ tailwindcss: "^3.1.0", autoprefixer: "^10.4.20" });
  });

  it("marks the files that run in the browser", () => {
    const code = (text: string) => completeNextProject({ "package.json": pkg({}), "app/page.jsx": text })["app/page.jsx"];
    expect(code("use client';\nexport default 1;")).toBe('"use client";\nexport default 1;');
    for (const text of ["const [a] = useState(1);", "const r = useRef<HTMLDivElement | null>(null);", "<form onSubmit={send} />", 'import { motion } from "framer-motion";']) {
      expect(code(text)).toBe(`"use client";\n\n${text}`);
    }
    expect(code('"use client";\nexport const metadata = {};')).toBe("export const metadata = {};");
    // Next.js refuses these in a client file, or the file is fine as it is.
    for (const text of ['export const metadata = {};\nuseState(1);', "export default async function Page() { return <a onClick={x} />; }", '// Home\n"use client";\nuseState(1);', "// useState(1)\n/**\n * useEffect(() => {})\n */\nexport default () => null;", PAGE]) {
      expect(code(text)).toBe(text);
    }
  });

  it("adds a well-known package that is imported, never an unknown one", () => {
    const files = completeNextProject({ "package.json": pkg({ react: "19.0.0-rc-f1c970039c-20240403" }), "app/page.jsx": 'import clsx from "clsx";\nimport { Star } from "@heroicons/react/24/solid";\nimport x from "made-up-name";' });
    expect(packagesOf(files)).toEqual({ next: "^14.2.0", react: "^19.0.0", clsx: "^2.1.1", "@heroicons/react": "^2.2.0" });
  });

  it("corrects a version that does not exist", () => {
    const files = completeNextProject({ "package.json": pkg({ "react-animate-on-scroll": "^3.6.8" }), "app/page.jsx": PAGE });
    expect(packagesOf(files)["react-animate-on-scroll"]).toBe("^2.1.9");
  });

  it("gives the @ alias its folder", () => {
    const files = completeNextProject({ "package.json": pkg({}), "src/app/page.tsx": 'import { a } from "@/lib/a";', "tsconfig.json": '{"compilerOptions":{"strict":true}}' });
    expect(JSON.parse(files["tsconfig.json"])).toEqual({ compilerOptions: { strict: true, paths: { "@/*": ["./src/*"] } } });
    const own = '{"compilerOptions":{"paths":{"@/*":["./x/*"]}}}';
    expect(completeNextProject({ "package.json": pkg({}), "src/app/page.tsx": 'import "@/a";', "tsconfig.json": own })["tsconfig.json"]).toBe(own);
    const bare = completeNextProject({ "package.json": pkg({}), "app/page.tsx": PAGE, "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}' });
    expect(JSON.parse(bare["tsconfig.json"]).compilerOptions.paths).toEqual({ "@/*": ["./src/*"] });
  });

  it("does not touch what is not a Next.js project", () => {
    for (const files of [{ "app/page.tsx": "useState(1)" }, { "package.json": "{", "app/page.tsx": "useState(1)" }]) expect(completeNextProject(files)).toBe(files);
    const app = { artifactVersion: 1, type: "react-app", payload: { files: { "package.json": pkg({}) } } } as BuilderArtifact;
    expect(completeCreation(app)).toBe(app);
    expect(completeCreation(null)).toBeNull();
  });
});
