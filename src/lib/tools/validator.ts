/**
 * Validates the files of a generated artifact (react-app, nextjs-bundle) before it is
 * saved: TypeScript files are type-checked with tsc, JavaScript files syntax-checked
 * with `node --check`. Neither runs the code.
 *
 * The file names and contents come from the model, which a user can steer, so they
 * are untrusted:
 * - a name must be a plain relative path (no `..`, no absolute path, no control or
 *   shell characters) and must resolve inside the temporary directory;
 * - no command goes through a shell: tsc and node are spawned with an argument list;
 * - tsc is the project's own `typescript` package, never `npx` (which could fetch an
 *   unrelated package named `tsc` from the registry); when it is not installed in the
 *   runtime, validation is skipped and says so;
 * - file count, file size, run time and output size are bounded.
 */

import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

type FileMap = Record<string, string>;

export type ValidationResult = {
  success: boolean;
  exitCode: number;
  details?: string;
  /** True when nothing was checked (no compiler in this runtime). */
  skipped?: boolean;
};

export type ValidatorOptions = {
  /**
   * Path of tsc's entry script. Default: `node_modules/typescript/bin/tsc` under the cwd;
   * null means not available. For tests.
   */
  tscPath?: string | null;
  /** Time limit for each check. Default 20 s. */
  timeoutMs?: number;
};

export const VALIDATOR_LIMITS = {
  maxFiles: 200,
  maxFileBytes: 1_000_000,
  maxTotalBytes: 5_000_000,
  maxOutputBytes: 1_000_000,
  timeoutMs: 20_000,
} as const;

/** Letters, digits and the punctuation Next.js routes use: `[slug]`, `(group)`, `@slot`. */
const SAFE_PATH = /^[A-Za-z0-9._@()[\]+-]+(\/[A-Za-z0-9._@()[\]+-]+)*$/;

/**
 * The relative path a file may be written to, or null when the name is unsafe.
 * Backslashes count as separators; a leading slash is dropped, as before.
 */
export function safeRelativePath(name: string): string | null {
  if (typeof name !== "string" || name.length === 0 || name.length > 300) return null;
  const rel = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!SAFE_PATH.test(rel)) return null;
  if (rel.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return rel;
}

function isInside(base: string, target: string): boolean {
  const relative = path.relative(base, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** The project's tsc, found on disk (not through the bundler, which would try to bundle it). */
function resolveTscPath(): string | null {
  const candidate = path.join(process.cwd(), "node_modules", "typescript", "bin", "tsc");
  return fs.existsSync(candidate) ? candidate : null;
}

function failure(details: string): ValidationResult {
  return { success: false, exitCode: 1, details };
}

function run(command: string, args: string[], cwd: string, timeoutMs: number): ValidationResult | null {
  const res = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    shell: false,
    timeout: timeoutMs,
    maxBuffer: VALIDATOR_LIMITS.maxOutputBytes,
    windowsHide: true,
  });
  if (res.error) {
    const timedOut = (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
    return failure(timedOut ? `validation timed out after ${timeoutMs} ms` : `validation could not run: ${res.error.message}`);
  }
  if (res.status !== 0) {
    return { success: false, exitCode: res.status ?? 1, details: res.stderr || res.stdout };
  }
  return null;
}

export async function validateGeneratedModule(
  input: string | FileMap,
  options: ValidatorOptions = {},
): Promise<ValidationResult> {
  const tscPath = options.tscPath === undefined ? resolveTscPath() : options.tscPath;
  const timeoutMs = options.timeoutMs ?? VALIDATOR_LIMITS.timeoutMs;

  if (typeof input === "string") {
    // A path to one file on disk. Made absolute so it can never read as a tsc option.
    const file = path.resolve(input);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return failure("file not found");
    if (!tscPath) return { success: false, exitCode: -1, skipped: true, details: "typescript is not installed in this runtime" };
    return run(process.execPath, [tscPath, "--noEmit", "--pretty", "false", file], path.dirname(file), timeoutMs) ?? { success: true, exitCode: 0 };
  }

  if (!input || typeof input !== "object") return failure("no files");
  const entries = Object.entries(input);
  if (entries.length > VALIDATOR_LIMITS.maxFiles) return failure(`too many files (${entries.length} > ${VALIDATOR_LIMITS.maxFiles})`);

  // Check every name and size before anything is written.
  const planned: Array<{ rel: string; content: string }> = [];
  let total = 0;
  for (const [name, content] of entries) {
    const rel = safeRelativePath(name);
    if (!rel) return failure("unsafe file path in artifact");
    if (typeof content !== "string") return failure("file content is not text");
    const size = Buffer.byteLength(content, "utf8");
    if (size > VALIDATOR_LIMITS.maxFileBytes) return failure("file too large");
    total += size;
    if (total > VALIDATOR_LIMITS.maxTotalBytes) return failure("artifact too large");
    planned.push({ rel, content });
  }

  const tsFiles = planned.filter((f) => /\.(ts|tsx)$/i.test(f.rel));
  const jsFiles = planned.filter((f) => /\.(js|jsx)$/i.test(f.rel));
  if (tsFiles.length > 0 && !tscPath) {
    return { success: false, exitCode: -1, skipped: true, details: "typescript is not installed in this runtime" };
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "quill-artifact-"));
  try {
    const written = new Map<string, string>();
    for (const { rel, content } of planned) {
      const dest = path.resolve(tmp, rel);
      if (!isInside(tmp, dest)) return failure("unsafe file path in artifact");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, { encoding: "utf8", flag: "wx" });
      written.set(rel, dest);
    }

    if (tsFiles.length > 0 && tscPath) {
      const files = tsFiles.map((f) => written.get(f.rel)!);
      const result = run(process.execPath, [tscPath, "--noEmit", "--skipLibCheck", "--pretty", "false", ...files], tmp, timeoutMs);
      if (result) return result;
    }

    for (const f of jsFiles) {
      const result = run(process.execPath, ["--check", written.get(f.rel)!], tmp, timeoutMs);
      if (result) return result;
    }

    return { success: true, exitCode: 0 };
  } catch (error) {
    return failure(`validation could not run: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {}
  }
}

const validator = { validateGeneratedModule };

export default validator;
