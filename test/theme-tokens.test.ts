import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// A colour class with a hex value (bg-[#0E1015], text-[#D4D4D8]…) keeps one colour in both
// themes: that is how /privacy and /terms stayed dark on the light site (issue #140). Pages and
// components use the quill-* tokens from globals.css, which follow the .dark class.
const HEX_COLOUR_CLASS =
  /\b(?:bg|text|border|from|to|via|ring|fill|stroke|placeholder|decoration|outline|divide|caret|accent)-\[#[0-9a-fA-F]{3,8}\]/;

// Files allowed to keep a hex colour class, with the reason. Keep this short.
const ALLOWED: Record<string, string> = {};

const ROOT = join(__dirname, "..");
const SCANNED_DIRS = ["src/app", "src/components"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|jsx?)$/.test(name) ? [path] : [];
  });
}

describe("theme tokens", () => {
  it("detects the classes it is meant to catch", () => {
    for (const bad of ["bg-[#0E1015]", "hover:text-[#D4D4D8]", "border-[#272B33]", "from-[#F87171]"]) {
      expect(HEX_COLOUR_CLASS.test(bad), bad).toBe(true);
    }
    for (const ok of ["bg-quill-bg", "text-quill-text", "bg-[rgba(239,68,68,0.1)]", "w-[120px]"]) {
      expect(HEX_COLOUR_CLASS.test(ok), ok).toBe(false);
    }
  });

  it("has no hex colour class in src/app and src/components", () => {
    const offenders: string[] = [];
    for (const dir of SCANNED_DIRS) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        const path = relative(ROOT, file);
        if (ALLOWED[path]) continue;
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, index) => {
            if (HEX_COLOUR_CLASS.test(line)) offenders.push(`${path}:${index + 1}`);
          });
      }
    }
    expect(offenders).toEqual([]);
  });
});
