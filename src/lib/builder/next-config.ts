import { isOverTime, withinTime } from "@/lib/tools/time-limit";

const CONVERT_MS = 500;

type PackageJson = {
  type?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
};

export function readPackageJson(source: unknown): PackageJson {
  try {
    return (JSON.parse(String(source ?? "{}")) as PackageJson | null) ?? {};
  } catch {
    return {};
  }
}

/**
 * Next.js reads `next.config.ts` from version 15 and stops at start-up before it. An older project
 * leaves for Live Preview, a ZIP, the setup script or GitHub with the same config as JavaScript.
 * On the server only: the compiler is too large for a browser.
 */
export async function withReadableNextConfig<T>(files: Record<string, T | string>): Promise<Record<string, T | string>> {
  const source = files["next.config.ts"];
  // Next.js takes the JavaScript file when there are two.
  if (typeof source !== "string" || files["next.config.js"] !== undefined || files["next.config.mjs"] !== undefined) {
    return files;
  }
  const { type, dependencies, devDependencies } = readPackageJson(files["package.json"]);
  const major = /\d+/.exec(String(dependencies?.next ?? devDependencies?.next ?? ""))?.[0];
  if (!major || Number(major) >= 15) return files;

  const { default: ts } = await import("typescript");
  let outputText: string;
  try {
    const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
    outputText = withinTime(CONVERT_MS, () => ts.transpileModule(source, { compilerOptions, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }).outputText);
  } catch (error) {
    // No config is that long: the file leaves as it is.
    if (isOverTime(error)) return files;
    throw error;
  }
  // `module.exports` works in a .js file only.
  const isCommonJs = type !== "module" && /^\s*module\.exports\b/m.test(outputText);
  const name = isCommonJs ? "next.config.js" : "next.config.mjs";
  // In the place of the original, so that the files keep their order.
  return Object.fromEntries(
    Object.entries(files).map(([path, content]) =>
      path === "next.config.ts" ? [name, outputText] : [path, content],
    ),
  );
}

/**
 * A generated project often mixes versions that `npm install` refuses, such as Next.js 14 with
 * React 19, or uses TypeScript without its packages, which stops `next build`. Live Preview installs
 * with --legacy-peer-deps: the project leaves with the same setting, and with what is missing.
 */
export function withInstallableNext<T>(files: Record<string, T | string>): Record<string, T | string> {
  const pkg = readPackageJson(files["package.json"]);
  const { dependencies, devDependencies } = pkg;
  if (!dependencies?.next && !devDependencies?.next) return files;

  const added: Record<string, string> = files[".npmrc"] === undefined ? { ".npmrc": "legacy-peer-deps=true\n" } : {};
  if (Object.keys(files).some((path) => /\.tsx?$/.test(path))) {
    const react = /\d+/.exec(String(dependencies?.react ?? ""))?.[0] ?? "19";
    const needed = { typescript: "^5", "@types/node": "^22", "@types/react": `^${react}` };
    const missing = Object.entries(needed).filter(([name]) => !dependencies?.[name] && !devDependencies?.[name]);
    if (missing.length > 0) {
      const complete = { ...pkg, devDependencies: { ...devDependencies, ...Object.fromEntries(missing) } };
      added["package.json"] = `${JSON.stringify(complete, null, 2)}\n`;
    }
  }
  return { ...files, ...added };
}

const CONFIG_FILES = ["next.config.js", "next.config.mjs", "next.config.ts"];
const TOLERANT = `  // Lets "next build" finish despite type errors. Remove the line below to check types again.
  typescript: { ignoreBuildErrors: true },`;

/**
 * `next build` stops at the first type error, even in a project that runs well, and generated code
 * has some. The config of a ZIP or setup script says to build anyway: code that does not compile, or
 * a page that fails while it is built, still stops the build. A config with its own choice, or
 * written in another form, stays as it is.
 */
export function withTypeErrorsAllowed<T>(files: Record<string, T | string>): Record<string, T | string> {
  const { dependencies, devDependencies } = readPackageJson(files["package.json"]);
  if (!dependencies?.next && !devDependencies?.next) return files;
  if (!Object.keys(files).some((path) => /\.tsx?$/.test(path))) return files;

  const path = CONFIG_FILES.find((name) => files[name] !== undefined);
  if (!path) return { ...files, "next.config.mjs": `export default {\n${TOLERANT}\n};\n` };
  const source = files[path];
  if (typeof source !== "string" || /\btypescript\b["']?\s*:/.test(source)) return files;

  const exported = /^(?:export default|module\.exports =) (?:\{|(\w{1,60})(?![\w(.]))/m.exec(source);
  const start = exported?.[1]
    ? new RegExp(`^(?:const|let|var) ${exported[1]}(?:: ?[\\w.]+)? = \\{`, "m").exec(source)
    : exported;
  if (!start) return files;
  const end = start.index + start[0].length;
  const rest = source.slice(end);
  return { ...files, [path]: `${source.slice(0, end)}\n${TOLERANT}${/^[ \t]*\r?\n/.test(rest) ? "" : "\n"}${rest}` };
}
