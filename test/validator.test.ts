import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveInside, validateGeneratedModule } from "@/lib/tools/validator";

const marker = path.join(os.tmpdir(), `quill-validator-pwned-${process.pid}`);
afterEach(() => fs.rmSync(marker, { force: true }));

describe("resolveInside", () => {
  const base = path.join(os.tmpdir(), "quill-base");
  it("keeps ordinary and leading-slash paths inside the base", () => {
    expect(resolveInside(base, "app/page.tsx")).toBe(path.join(base, "app/page.tsx"));
    expect(resolveInside(base, "/src/a.ts")).toBe(path.join(base, "src/a.ts"));
  });
  it("refuses paths that leave the base", () => {
    for (const rel of ["../x.ts", "a/../../x.ts", "..", "", "/", "a/\0.ts", "C:/x.ts", "C:\\x.ts"]) {
      expect(resolveInside(base, rel)).toBeNull();
    }
  });
});

describe("validateGeneratedModule", () => {
  it("does not run a shell command hidden in a file name", async () => {
    const name = `a.ts; touch ${marker}; #.ts`;
    await validateGeneratedModule({ [name]: "export const a: number = 1;\n" });
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("refuses a bundle with a path traversal and writes nothing outside", async () => {
    const escape = `../../../../../../${path.relative("/", marker)}`;
    const res = await validateGeneratedModule({ "ok.ts": "export {};\n", [escape]: "x" });
    expect(res.success).toBe(false);
    expect(res.details).toMatch(/Unsafe file path/);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("refuses a string path that would read as a compiler option", async () => {
    const res = await validateGeneratedModule("--help");
    expect(res).toMatchObject({ success: false, details: "Unsafe file path" });
  });

  it("accepts valid TypeScript and JavaScript", async () => {
    const res = await validateGeneratedModule({
      "src/a.ts": "export const a: number = 1;\n",
      "src/b.js": "module.exports = 2;\n",
    });
    expect(res).toMatchObject({ success: true, exitCode: 0 });
  }, 60_000);

  it("reports a TypeScript type error", async () => {
    const res = await validateGeneratedModule({ "a.ts": "export const a: number = 'x';\n" });
    expect(res.success).toBe(false);
    expect(res.details).toMatch(/TS2322/);
  }, 60_000);

  it("reports a JavaScript syntax error", async () => {
    const res = await validateGeneratedModule({ "a.js": "function (\n" });
    expect(res.success).toBe(false);
  });
});
