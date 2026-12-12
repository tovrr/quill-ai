import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// UTF-8 text that was once decoded as Windows-1252 and saved again ("mojibake") shows up as
// these sequences: "â€¢" for "•", "â€¦" for "…", "Â·" for "·", "Ã©" for "é", "ðŸ" for emoji.
// They reached production in the chat bullets and several pages; this keeps them out.
const MOJIBAKE = /â€|â”|â†|Â[·°©® ]|Ã[\u0080-¿]|ðŸ/;

const ROOT = join(__dirname, "..");
const SCANNED_DIRS = ["src"];
const EXTENSIONS = /\.(tsx?|jsx?|mjs|css|md|json)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return EXTENSIONS.test(name) ? [path] : [];
  });
}

describe("source encoding", () => {
  it("detects the mojibake sequences it is meant to catch", () => {
    for (const broken of ["â€¢", "Loadingâ€¦", "a Â· b", "cafÃ©", "â”€â”€", "Manage â†’"]) {
      expect(MOJIBAKE.test(broken), broken).toBe(true);
    }
    for (const clean of ["•", "Loading…", "a · b", "café", "──", "→", "Â"]) {
      expect(MOJIBAKE.test(clean), clean).toBe(false);
    }
  });

  it("has no mojibake in src/", () => {
    const offenders: string[] = [];
    for (const dir of SCANNED_DIRS) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, index) => {
            if (MOJIBAKE.test(line)) offenders.push(`${relative(ROOT, file)}:${index + 1}`);
          });
      }
    }
    expect(offenders).toEqual([]);
  });
});
