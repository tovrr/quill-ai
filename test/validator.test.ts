import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VALIDATOR_LIMITS, safeRelativePath, validateGeneratedModule } from "@/lib/tools/validator";

let sandbox: string;
let marker: string;

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "quill-validator-test-"));
  marker = path.join(sandbox, "pwned");
});

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe("safeRelativePath", () => {
  it.each([
    ["src/app/page.tsx", "src/app/page.tsx"],
    ["/src/index.ts", "src/index.ts"],
    ["app\\[slug]\\page.tsx", "app/[slug]/page.tsx"],
    ["app/(marketing)/@modal/page.tsx", "app/(marketing)/@modal/page.tsx"],
  ])("accepts %s", (name, expected) => {
    expect(safeRelativePath(name)).toBe(expected);
  });

  it.each([
    "../evil.ts",
    "src/../../evil.ts",
    "..\\evil.ts",
    "C:/Windows/evil.ts",
    "a;touch x;.ts",
    "$(id).ts",
    "`id`.ts",
    "a b.ts",
    "a\u0000.ts",
    "a\n.ts",
    "",
    "./",
    "src//a.ts",
  ])("rejects %j", (name) => {
    expect(safeRelativePath(name)).toBeNull();
  });
});

describe("validateGeneratedModule: untrusted file names", () => {
  it("does not write outside its temporary directory", async () => {
    const escape = path.relative(os.tmpdir(), marker); // e.g. quill-validator-test-x/pwned
    const result = await validateGeneratedModule({ [`../${escape}.js`]: "export const a = 1;\n" });
    expect(result.success).toBe(false);
    expect(fs.existsSync(`${marker}.js`)).toBe(false);
  });

  it("never runs a command hidden in a file name", async () => {
    const name = `a;touch ${marker};b.ts`;
    const result = await validateGeneratedModule({ [name]: "export const a: number = 1;\n" });
    expect(result.success).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("writes nothing when one name is unsafe, even after safe ones", async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("quill-artifact-")).length;
    const result = await validateGeneratedModule({ "ok.js": "1;\n", "../x.js": "1;\n" });
    expect(result).toMatchObject({ success: false, details: "unsafe file path in artifact" });
    const after = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("quill-artifact-")).length;
    expect(after).toBe(before);
  });

  it("bounds the number and size of files", async () => {
    const many = Object.fromEntries(
      Array.from({ length: VALIDATOR_LIMITS.maxFiles + 1 }, (_, i) => [`f${i}.js`, "1;\n"]),
    );
    expect((await validateGeneratedModule(many)).success).toBe(false);
    const big = { "big.js": "x".repeat(VALIDATOR_LIMITS.maxFileBytes + 1) };
    expect(await validateGeneratedModule(big)).toMatchObject({ success: false, details: "file too large" });
  });
});

describe("validateGeneratedModule: checks", () => {
  it("passes valid TypeScript and JavaScript", async () => {
    const result = await validateGeneratedModule({
      "src/a.ts": "export const a: number = 1;\n",
      "src/b.js": "export const b = 2;\n",
    });
    expect(result).toEqual({ success: true, exitCode: 0 });
  }, 30_000);

  it("reports a TypeScript type error", async () => {
    const result = await validateGeneratedModule({ "a.ts": "export const a: number = 'nope';\n" });
    expect(result.success).toBe(false);
    expect(result.details).toContain("TS2322");
  }, 30_000);

  it("reports a JavaScript syntax error", async () => {
    // Known limit, unchanged here: on Node 22, `node --check` misses syntax errors in a
    // file that uses import/export. Real validation is a later pull request.
    const result = await validateGeneratedModule({ "a.js": "const = ;\n" });
    expect(result.success).toBe(false);
  });

  it("skips TypeScript, and says so, when the compiler is not installed", async () => {
    const result = await validateGeneratedModule({ "a.ts": "export const a = 1;\n" }, { tscPath: null });
    expect(result).toMatchObject({ success: false, skipped: true });
  });

  it("stops a check that runs too long", async () => {
    const slow = path.join(sandbox, "slow-tsc.js");
    fs.writeFileSync(slow, "setTimeout(() => {}, 10_000);\n");
    const result = await validateGeneratedModule({ "a.ts": "1;\n" }, { tscPath: slow, timeoutMs: 300 });
    expect(result).toMatchObject({ success: false });
    expect(result.details).toContain("timed out");
  });

  it("treats a string as a file path, never as a command or an option", async () => {
    expect(await validateGeneratedModule(`x; touch ${marker}`)).toMatchObject({ success: false });
    expect(await validateGeneratedModule("--version")).toMatchObject({ success: false, details: "file not found" });
    expect(fs.existsSync(marker)).toBe(false);
  });
});
