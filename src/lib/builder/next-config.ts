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
