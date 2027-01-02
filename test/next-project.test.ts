import { describe, expect, it } from "vitest";
import { missingImports, type BuilderArtifact } from "@/lib/builder/artifacts";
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
    const texts = [fill("from", " "), fill("import(", " "), fill("", "from "), fill("", "import a "), fill("useState", " "), fill("export", " "), fill("", "/* a */\n"), fill("@import", " "), fill("", "// "), fill("", "\t"), fill("", "import "), fill("", "} from \"./"), fill("", "export a from\n")];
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

  it("adds the style sheet that a Tailwind project imports and does not have", () => {
    const layout = 'import type { Metadata } from "next";\nimport "./globals.css";\n\nexport const metadata: Metadata = {};\nexport default function Layout({ children }) { return children; }\n';
    const three = completeNextProject({ "package.json": pkg({ tailwindcss: "^3.0.0" }), "app/layout.tsx": layout, "app/page.tsx": PAGE });
    expect(three["app/globals.css"]).toBe("@tailwind base;\n@tailwind components;\n@tailwind utilities;\n");
    expect(Object.keys(three)).toEqual(expect.arrayContaining(["postcss.config.mjs", "tailwind.config.mjs"]));
    expect(missingImports(three)).toEqual([]);
    expect(completeNextProject(three)).toBe(three);

    const four = completeNextProject({ "package.json": pkg({ tailwindcss: "^4.0.0", "@tailwindcss/postcss": "^4.0.0" }), "src/app/layout.tsx": layout.replace("./globals", "../styles/globals") });
    expect(four["src/styles/globals.css"]).toBe('@import "tailwindcss";\n');
    expect(four["tailwind.config.mjs"]).toBeUndefined();

    const noVersion = completeNextProject({ "package.json": pkg({}), "app/layout.tsx": layout, "tailwind.config.ts": "export default {};" });
    expect(noVersion["app/globals.css"]).toContain("@tailwind base;");
    expect(packagesOf(noVersion).tailwindcss).toBe("^3.4.17");

    // Without Tailwind, the missing styles are for the model to write.
    const plain = { "package.json": pkg({}), "app/layout.tsx": layout };
    expect(completeNextProject(plain)["app/globals.css"]).toBeUndefined();
    expect(missingImports(plain)).toEqual([{ file: "app/layout.tsx", spec: "./globals.css", target: "app/globals.css" }]);
  });

  it("never puts the base styles of Tailwind in a CSS module", () => {
    const sheet = ".a { color: red }";
    const tailwind = pkg({ tailwindcss: "^3.4.0" });
    const alone = completeNextProject({ "package.json": tailwind, "app/Home.module.css": sheet, "app/page.tsx": 'import s from "./Home.module.css";' });
    expect(alone["app/Home.module.css"]).toBe(sheet);

    const withLayout = completeNextProject({ "package.json": tailwind, "app/Home.module.css": sheet, "app/layout.tsx": 'import "./globals.css";' });
    expect(withLayout["app/Home.module.css"]).toBe(sheet);
    expect(withLayout["app/globals.css"]).toContain("@tailwind base;");

    const other = completeNextProject({ "package.json": tailwind, "app/Home.module.css": sheet, "app/main.css": "a {}" });
    expect(other["app/Home.module.css"]).toBe(sheet);
    expect(other["app/main.css"]).toContain("@tailwind base;");
  });

  it("keeps Tailwind 4 for a project set up for it, with its one import", () => {
    const setup = { "package.json": pkg({ tailwindcss: "^4.0.0", "@tailwindcss/postcss": "^4.0.0" }), "postcss.config.mjs": 'export default { plugins: { "@tailwindcss/postcss": {} } };' };
    const old = completeNextProject({ ...setup, "app/globals.css": '@import url("a.css");\n@tailwind base;\n@tailwind components;\n@tailwind utilities;\n\na { color: red }\n' });
    expect(old["app/globals.css"]).toBe('@import url("a.css");\n\n@import "tailwindcss";\n\na { color: red }\n');
    expect(packagesOf(old)).toMatchObject({ tailwindcss: "^4.0.0", "@tailwindcss/postcss": "^4.0.0" });
    expect(old["tailwind.config.mjs"]).toBeUndefined();
    expect(completeNextProject(old)).toBe(old);
    expect(completeNextProject({ ...setup, "app/globals.css": "a {}" })["app/globals.css"]).toBe('@import "tailwindcss";\n\na {}');
  });

  it("finds the relative imports that lead nowhere, and only them", () => {
    const code = 'import a from "./a";\nimport {\n  b,\n} from "../lib/b.js";\nexport { c } from "./c";\nimport d from "./gone";\nimport e from "next/link";\n// import "./f";\nconst g = \'import "./g"\';';
    const files = { "app/page.tsx": code, "app/a/index.tsx": "", "lib/b.ts": "", "app/c.jsx": "" };
    expect(missingImports(files)).toEqual([{ file: "app/page.tsx", spec: "./gone", target: "app/gone" }]);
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
    // A hook of the project, or any handler, may need the directive: the model moves the code, not us.
    for (const text of ["useCart();", "const a = useMemo(() => 1, []);", "const [a, go] = useTransition();", "const b = use(Cart);", "<div onScroll={f} />", "<Player onEnded={f} />"]) {
      const page = `"use client";\nexport const metadata = {};\n${text}`;
      expect(code(page)).toBe(page);
    }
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
    const withBase = (baseUrl: string, page: string) =>
      JSON.parse(completeNextProject({ "package.json": pkg({}), [page]: 'import "@/a";', "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl } }) })["tsconfig.json"]).compilerOptions.paths;
    expect(withBase(".", "src/app/page.tsx")).toEqual({ "@/*": ["./src/*"] });
    expect(withBase("./", "app/page.tsx")).toEqual({ "@/*": ["./*"] });
    expect(withBase("./src", "src/app/page.tsx")).toEqual({ "@/*": ["./*"] });
    expect(withBase("src/", "app/page.tsx")).toEqual({ "@/*": ["../*"] });
    expect(withBase("lib", "app/page.tsx")).toBeUndefined();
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
