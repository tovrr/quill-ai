/**
 * Prepares a generated Next.js bundle for a live preview.
 *
 * `next dev` refuses its hot-reload connection when the page is not opened on localhost, and
 * without that connection the page shows but never becomes interactive. The preview is opened on
 * the sandbox's own address, so that address, and only that one, goes in `allowedDevOrigins`. The
 * bundle's config file is kept next to a wrapper that takes its name.
 */

/** The names Next.js looks for, in its own order: the first one present is the one it reads. */
const CONFIG_FILES = ["next.config.js", "next.config.mjs", "next.config.ts"];
const USER_CONFIG_NAME = "next.config.original";

type PackageJson = {
  type?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
};

function readPackageJson(source: string | undefined): PackageJson {
  try {
    return (JSON.parse(source ?? "{}") as PackageJson | null) ?? {};
  } catch {
    return {};
  }
}

/**
 * Next.js reads `next.config.ts` from version 15 and stops at start-up before it. An older bundle
 * gets the same config as JavaScript, for the preview only.
 */
async function convertUnsupportedConfig(
  files: Record<string, string>,
  { dependencies, devDependencies }: PackageJson,
): Promise<Record<string, string>> {
  const { "next.config.ts": source, ...rest } = files;
  const major = /\d+/.exec(String(dependencies?.next ?? devDependencies?.next ?? ""))?.[0];
  if (source === undefined || !major || Number(major) >= 15) return files;
  if (files["next.config.js"] !== undefined || files["next.config.mjs"] !== undefined) return rest;

  const { default: ts } = await import("typescript");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  return { ...rest, "next.config.mjs": outputText };
}

export async function allowPreviewHost(
  bundle: Record<string, string>,
  host: string,
): Promise<Record<string, string>> {
  const packageJson = readPackageJson(bundle["package.json"]);
  const files = await convertUnsupportedConfig(bundle, packageJson);
  const allowed = JSON.stringify(host);
  const configFile = CONFIG_FILES.find((name) => files[name] !== undefined);
  if (!configFile) {
    return { ...files, "next.config.mjs": `export default { allowedDevOrigins: [${allowed}] };\n` };
  }

  const extension = configFile.slice("next.config.".length);
  const userFile = `${USER_CONFIG_NAME}.${extension}`;
  const isTypeScript = extension === "ts";
  // Next.js compiles a TypeScript config, so its import is static; the others load as written.
  const lines = [
    ...(isTypeScript ? ["// @ts-nocheck", `import * as original from "./${USER_CONFIG_NAME}";`] : []),
    "async function previewConfig(phase, context) {",
    isTypeScript ? "  const loaded = original;" : `  const loaded = await import("./${userFile}");`,
    "  const exported = loaded.default ?? loaded;",
    '  const config = typeof exported === "function" ? await exported(phase, context) : exported;',
    `  return { ...config, allowedDevOrigins: [...(config?.allowedDevOrigins ?? []), ${allowed}] };`,
    "}",
    extension === "js" && packageJson.type !== "module"
      ? "module.exports = previewConfig;"
      : "export default previewConfig;",
  ];

  return { ...files, [userFile]: files[configFile], [configFile]: `${lines.join("\n")}\n` };
}
