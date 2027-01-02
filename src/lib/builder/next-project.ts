import { missingImports, type BuilderArtifact } from "@/lib/builder/artifacts";
import { readPackageJson, withInstallableNext } from "@/lib/builder/next-config";

type Files = Record<string, string>;
type Versions = Record<string, string>;

const SOURCE = /\.[jt]sx?$/;
const SETTINGS = /(?:^|\/)[\w.-]+\.(?:config|test|spec)\.[cm]?[jt]sx?$/;

/** Packages that projects often import without naming them in package.json, with a version that works with React 18 and 19. */
const KNOWN_PACKAGES: Versions = {
  "@emailjs/browser": "^4.4.1",
  "@headlessui/react": "^2.2.0",
  "@heroicons/react": "^2.2.0",
  "chart.js": "^4.4.0",
  "class-variance-authority": "^0.7.1",
  clsx: "^2.1.1",
  "date-fns": "^3.6.0",
  "framer-motion": "^11.18.0",
  "lucide-react": "^0.468.0",
  "react-chartjs-2": "^5.3.0",
  "react-hook-form": "^7.54.0",
  "react-icons": "^5.4.0",
  recharts: "^2.15.0",
  "tailwind-merge": "^2.6.0",
  uuid: "^9.0.1",
  zod: "^3.24.0",
  zustand: "^5.0.0",
};

/** The model asks for versions 3 of it, which do not exist: nothing installs. */
const LAST_VERSIONS: Versions = { "react-animate-on-scroll": "^2.1.9" };

/** What runs in the browser only: a hook, an event handler, an animation. */
const CLIENT_CODE =
  /\buse(?:State|Effect|LayoutEffect|Ref|Reducer|Context|Transition|DeferredValue|Router|Pathname|SearchParams)\s*(?:<[^()\n]{0,200}>)?\(|\bcreateContext\b|["']framer-motion["']|\son(?:Click|Change|Submit|Input|KeyDown|MouseEnter|MouseLeave|Blur|Focus|Scroll)=\{/;
/** What may need the browser: any hook, the project's own too, and any event handler. */
const MAYBE_CLIENT_CODE = /\buse(?:[A-Z]\w*)?\s*[<(]|\bon[A-Z]\w*\s*=/;
/** What a client file may not hold. */
const SERVER_CODE =
  /\bexport\s+(?:const\s+(?:metadata|viewport|dynamic|revalidate)\b|(?:async\s+)?function\s+generate\w+|default\s+async\b)|["']use server["']|["'](?:server-only|next\/headers|(?:node:)?fs(?:\/promises)?)["']/;
/** Whether the file starts with "use client", after its comments. */
export function isClientFile(code: string): boolean {
  const next = /\s*(?:\/\/[^\n]*|(\/\*)|(["']use client["']))?/y;
  for (;;) {
    const from = next.lastIndex;
    const match = next.exec(code);
    if (match?.[2]) return true;
    if (match?.[1]) {
      const end = code.indexOf("*/", next.lastIndex);
      if (end < 0) return false;
      next.lastIndex = end + 2;
    } else if (!match || next.lastIndex === from) return false;
  }
}

/** The directive without its first quote, as the model often writes it: nothing compiles. */
const BROKEN_DIRECTIVE = /^\s*use client["']\s*;?/;

/** Without the lines that are only a comment. */
const withoutComments = (code: string) => code.replace(/^[ \t]*(?:\/\/|\*[ \t]).*$/gm, "");

/** Whether the code runs in the browser only, whatever the file says. */
export const needsClient = (code: string) => CLIENT_CODE.test(withoutComments(code));

function withClientDirective(code: string): string {
  const mended = code.replace(BROKEN_DIRECTIVE, '"use client";');
  const active = withoutComments(mended);
  // Next.js refuses metadata in a client file, and this one has no need to be one.
  if (isClientFile(mended) && /^export const metadata\b/m.test(mended) && !CLIENT_CODE.test(active) && !MAYBE_CLIENT_CODE.test(active)) {
    return mended.replace(/["']use client["']\s*;?\s*/, "");
  }
  if (isClientFile(mended) || !CLIENT_CODE.test(active) || SERVER_CODE.test(active)) return mended;
  return `"use client";\n\n${mended}`;
}

const importsOf = (code: string) => [...code.matchAll(/\b(?:from|import)\s*(?:\(\s*)?["']([^"'\n]+)["']/g)].map(([, name]) => name);

/** A CSS module takes only its own class names: the base styles of Tailwind in it stop the build. */
const isGlobalStyles = (path: string) => /(?<!\.module)\.css$/.test(path);

/** The style sheet of a Tailwind project that imports one and has none: the build stops on it. */
function missingStyles(files: Files, versions: Versions): Files {
  const postcss = Object.entries(files).find(([path]) => path.startsWith("postcss.config."))?.[1];
  const hasConfig = Object.keys(files).some((path) => path.startsWith("tailwind.config."));
  const hasV4Plugin = Boolean(versions["@tailwindcss/postcss"]);
  if ((!versions.tailwindcss && !hasV4Plugin && !hasConfig) || Object.keys(files).some((path) => isGlobalStyles(path))) return {};
  const sheet = missingImports(files).find(({ target }) => isGlobalStyles(target));
  if (!sheet) return {};
  // A tailwind.config file is how version 3 is set up.
  const major = /\d+/.exec(versions.tailwindcss ?? "")?.[0] ?? (hasConfig && !hasV4Plugin ? "3" : "4");
  const isV4 = postcss === undefined ? major === "4" : postcss.includes("@tailwindcss/postcss");
  return { [sheet.target]: isV4 ? '@import "tailwindcss";\n' : "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n" };
}

/** Puts a text in a style sheet, after its own imports: an @import must stay before every other rule. */
function afterImports(css: string, text: string): string {
  const [imports] = /^(?:\s|\/\*[\s\S]*?\*\/|@(?:import|charset)[^\n]*;[ \t]*(?=\n|$))*/.exec(css) ?? [""];
  return `${imports}${imports && !imports.endsWith("\n") ? "\n" : ""}${text}\n${css.slice(imports.length)}`;
}

/** The settings of Tailwind. Without them, its classes do nothing and the site has no style. */
function tailwindSetup(files: Files, versions: Versions): { files: Files; packages: Versions } {
  const styles = Object.entries(files).filter(([path]) => /\.css$/.test(path));
  const isV4 = styles.some(([, css]) => /@import\s+["']tailwindcss/.test(css));
  const hasDirectives = styles.some(([, css]) => /@tailwind\s/.test(css));
  if (!isV4 && !hasDirectives && !versions.tailwindcss) return { files: {}, packages: {} };

  const has = (name: string) => Object.keys(files).some((path) => path.startsWith(`${name}.`) || path === `.${name.replace(".config", "rc")}`);
  const main = styles.find(([path]) => /(?:^|\/)globals?\.css$/.test(path)) ?? styles.find(([path]) => isGlobalStyles(path));
  // Set up for version 4, with the directives of version 3 or none.
  const postcss = Object.entries(files).find(([path]) => path.startsWith("postcss.config."))?.[1];
  if (!isV4 && main && !has("tailwind.config") && postcss?.includes("@tailwindcss/postcss")) {
    const css = main[1].replace(/^[ \t]*@tailwind[ \t]+\w+[ \t]*;?[ \t]*\n?/gm, "");
    return { files: { [main[0]]: afterImports(css, '@import "tailwindcss";\n') }, packages: { tailwindcss: "^4.0.0", "@tailwindcss/postcss": "^4.0.0" } };
  }
  // A project that has its own settings knows its version.
  if (has("postcss.config") && (isV4 || has("tailwind.config"))) return { files: {}, packages: {} };
  if (isV4) {
    return {
      files: has("postcss.config") ? {} : { "postcss.config.mjs": 'export default { plugins: { "@tailwindcss/postcss": {} } };\n' },
      packages: { tailwindcss: "^4.0.0", "@tailwindcss/postcss": "^4.0.0" },
    };
  }

  const added: Files = {};
  if (!has("postcss.config")) added["postcss.config.mjs"] = "export default { plugins: { tailwindcss: {}, autoprefixer: {} } };\n";
  if (!has("tailwind.config")) {
    added["tailwind.config.mjs"] =
      'export default {\n  content: ["./{app,src,components,pages,lib}/**/*.{js,jsx,ts,tsx,mdx}"],\n  theme: { extend: {} },\n  plugins: [],\n};\n';
  }
  if (!hasDirectives && main) added[main[0]] = afterImports(main[1], "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n");
  return { files: added, packages: { tailwindcss: "^3.4.17", postcss: "^8.4.49", autoprefixer: "^10.4.20" } };
}

/** `@/lib/x` needs its alias in tsconfig.json or jsconfig.json, and without a baseUrl, its folders start with "./". */
function withAlias(files: Files): Files {
  const isUsed = Object.entries(files).some(([path, code]) => SOURCE.test(path) && importsOf(code).some((name) => name.startsWith("@/")));
  const name = files["tsconfig.json"] === undefined && files["jsconfig.json"] !== undefined ? "jsconfig.json" : "tsconfig.json";
  let config: { compilerOptions?: Record<string, unknown> } | null;
  try {
    config = JSON.parse(files[name] ?? "{}");
  } catch {
    return {};
  }
  const options = config?.compilerOptions ?? {};
  // A path starts from the baseUrl, when there is one.
  const base = typeof options.baseUrl === "string" ? options.baseUrl.replace(/^\.\/?|\/$/g, "") : "";
  if (options.baseUrl && (options.paths || (base !== "" && base !== "src"))) return {};
  if (options.paths) {
    const folders = Object.entries(options.paths as Record<string, unknown>);
    const isBare = (folder: unknown) => typeof folder === "string" && /^[\w*@]/.test(folder);
    if (!folders.some(([, list]) => Array.isArray(list) && list.some(isBare))) return {};
    const paths = Object.fromEntries(folders.map(([alias, list]) => [alias, Array.isArray(list) ? list.map((folder) => (isBare(folder) ? `./${folder}` : folder)) : list]));
    return { [name]: `${JSON.stringify({ ...config, compilerOptions: { ...options, paths } }, null, 2)}\n` };
  }
  if (!isUsed) return {};
  const root = Object.keys(files).some((path) => path.startsWith("src/app/")) ? (base ? "./*" : "./src/*") : base ? "../*" : "./*";
  return { [name]: `${JSON.stringify({ ...config, compilerOptions: { ...options, paths: { "@/*": [root] } } }, null, 2)}\n` };
}

function withPackages(files: Files, setup: Versions): Files {
  const source = files["package.json"];
  const pkg = readPackageJson(source);
  // Without Next.js in it, or unreadable, it is not ours to complete.
  if (!pkg.dependencies?.next && !pkg.devDependencies?.next) return {};
  const dependencies = { ...pkg.dependencies } as Versions;
  const devDependencies = { ...pkg.devDependencies } as Versions;
  const before = JSON.stringify([dependencies, devDependencies]);

  for (const list of [dependencies, devDependencies]) {
    for (const name of ["next", "react", "react-dom"]) {
      // A preview version, such as 19.0.0-rc-f1c970039c-20240403: most of them do not exist.
      const major = /^\D{0,2}(\d+)\.[\d.]+-/.exec(String(list[name] ?? ""))?.[1];
      if (major) list[name] = `^${major}.0.0`;
    }
    for (const [name, version] of Object.entries(LAST_VERSIONS)) {
      if (Number(/\d+/.exec(String(list[name] ?? ""))?.[0] ?? 0) > Number(/\d+/.exec(version)?.[0])) list[name] = version;
    }
  }
  const names = new Set(
    Object.entries(files)
      .filter(([path]) => SOURCE.test(path) && !SETTINGS.test(path))
      .flatMap(([, code]) => importsOf(code))
      .map((name) => /^(?:@[\w.-]+\/)?[\w.-]+/.exec(name)?.[0] ?? ""),
  );
  for (const name of names) {
    if (Object.hasOwn(KNOWN_PACKAGES, name) && !dependencies[name] && !devDependencies[name]) dependencies[name] = KNOWN_PACKAGES[name];
  }
  const postcss = Object.entries(files).find(([path]) => path.startsWith("postcss.config."))?.[1] ?? "";
  if (/\bautoprefixer\b/.test(postcss) && !dependencies.autoprefixer && !devDependencies.autoprefixer) devDependencies.autoprefixer = "^10.4.20";
  for (const [name, version] of Object.entries(setup)) {
    const list = dependencies[name] ? dependencies : devDependencies;
    // The settings above are for this major version.
    if (/\d+/.exec(list[name] ?? "")?.[0] !== /\d+/.exec(version)?.[0]) list[name] = version;
  }
  if (before === JSON.stringify([dependencies, devDependencies])) return {};
  return { "package.json": `${JSON.stringify({ ...pkg, dependencies, devDependencies }, null, 2)}\n` };
}

/**
 * A Next.js project with what the model most often forgets, and that needs no model to add: the
 * settings of Tailwind, its style sheet, "use client", the packages it imports, the "@/" alias. What the project
 * already has stays as it is, and a complete project comes back as the same object.
 */
export function completeNextProject(files: Files): Files {
  const pkg = readPackageJson(files["package.json"]);
  if (!pkg.dependencies?.next && !pkg.devDependencies?.next) return files;
  const versions = { ...pkg.dependencies, ...pkg.devDependencies } as Versions;
  const sources: Files = Object.fromEntries(
    Object.entries(files).map(([path, code]) => [path, SOURCE.test(path) && !SETTINGS.test(path) && typeof code === "string" ? withClientDirective(code) : code]),
  );
  Object.assign(sources, missingStyles(sources, versions));
  const tailwind = tailwindSetup(sources, versions);
  const completed = withInstallableNext<string>({
    ...sources,
    ...tailwind.files,
    ...withAlias(sources),
    ...withPackages(sources, tailwind.packages),
  });
  const isSame = Object.keys(completed).length === Object.keys(files).length && Object.entries(completed).every(([path, code]) => files[path] === code);
  return isSame ? files : completed;
}

/** The same for a creation of the builder; any other kind is returned as it is. */
export function completeCreation<T extends BuilderArtifact | null>(artifact: T): T {
  if (artifact?.type !== "nextjs-bundle") return artifact;
  const files = completeNextProject(artifact.payload.files);
  return files === artifact.payload.files ? artifact : { ...artifact, payload: { ...artifact.payload, files } };
}
