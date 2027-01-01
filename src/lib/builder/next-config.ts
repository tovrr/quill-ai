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
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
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
