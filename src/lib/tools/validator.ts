import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

type FileMap = Record<string, string>;
type ValidationResult = { success: boolean; exitCode: number; details?: string };

const CHECK_TIMEOUT_MS = 60_000;

/**
 * Where the TypeScript compiler of this project lives. The file names checked here come from
 * model output, so the compiler is started directly with `node`, never through a shell or
 * `npx` (which could also fetch a package from the network at runtime).
 */
function resolveTscPath(): string | null {
  const candidate = path.join(process.cwd(), "node_modules", "typescript", "bin", "tsc");
  return fs.existsSync(candidate) ? candidate : null;
}

/**
 * The absolute path of `rel` inside `base`, or null when `rel` is absolute, empty, holds a
 * NUL byte or leaves `base` (`../`, `a/../../`). A leading slash is treated as relative, as
 * before.
 */
export function resolveInside(base: string, rel: string): string | null {
  if (typeof rel !== "string" || rel.includes("\0")) return null;
  const trimmed = rel.replace(/^[\\/]+/, "");
  if (!trimmed || path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return null;
  const dest = path.resolve(base, trimmed);
  const fromBase = path.relative(base, dest);
  if (!fromBase || fromBase.startsWith("..") || path.isAbsolute(fromBase)) return null;
  return dest;
}

function runTsc(args: string[]): ValidationResult {
  const tsc = resolveTscPath();
  if (!tsc) return { success: false, exitCode: 1, details: "TypeScript compiler not available" };
  const res = spawnSync(process.execPath, [tsc, ...args], {
    shell: false,
    encoding: "utf8",
    timeout: CHECK_TIMEOUT_MS,
  });
  return { success: res.status === 0, exitCode: res.status ?? 1, details: res.stderr || res.stdout };
}

export async function validateGeneratedModule(input: string | FileMap): Promise<ValidationResult> {
  if (typeof input === "string") {
    // A path that starts with "-" would be read as a compiler option.
    if (!input || input.startsWith("-") || input.includes("\0")) {
      return { success: false, exitCode: 1, details: "Unsafe file path" };
    }
    return runTsc(["--noEmit", input]);
  }

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "quill-artifact-"));
  try {
    // Check every path before writing anything: one unsafe name refuses the whole bundle.
    const entries: Array<{ rel: string; dest: string; content: string }> = [];
    for (const [rel, content] of Object.entries(input)) {
      const dest = resolveInside(base, rel);
      if (!dest) return { success: false, exitCode: 1, details: `Unsafe file path: ${JSON.stringify(rel)}` };
      entries.push({ rel, dest, content });
    }

    const tsFiles: string[] = [];
    const jsFiles: string[] = [];
    for (const { rel, dest, content } of entries) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, String(content), "utf8");
      if (/\.(ts|tsx)$/i.test(rel)) tsFiles.push(dest);
      if (/\.(js|jsx)$/i.test(rel)) jsFiles.push(dest);
    }

    if (tsFiles.length > 0) {
      const res = runTsc(["--noEmit", "--skipLibCheck", ...tsFiles]);
      if (!res.success) return res;
    }

    for (const file of jsFiles) {
      const res = spawnSync(process.execPath, ["--check", file], {
        shell: false,
        encoding: "utf8",
        timeout: CHECK_TIMEOUT_MS,
      });
      if (res.status !== 0) return { success: false, exitCode: res.status ?? 1, details: res.stderr || res.stdout };
    }

    return { success: true, exitCode: 0 };
  } finally {
    try {
      fs.rmSync(base, { recursive: true, force: true });
    } catch {}
  }
}

const validator = { validateGeneratedModule };

export default validator;
