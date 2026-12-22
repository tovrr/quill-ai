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

function isEsmPackage(packageJson: string | undefined): boolean {
  try {
    return (JSON.parse(packageJson ?? "{}") as { type?: unknown } | null)?.type === "module";
  } catch {
    return false;
  }
}

export function allowPreviewHost(files: Record<string, string>, host: string): Record<string, string> {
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
    extension === "js" && !isEsmPackage(files["package.json"])
      ? "module.exports = previewConfig;"
      : "export default previewConfig;",
  ];

  return { ...files, [userFile]: files[configFile], [configFile]: `${lines.join("\n")}\n` };
}
