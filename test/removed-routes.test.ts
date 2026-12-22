import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Routes nothing used, removed: with no route file, Next.js answers 404, with or without a session.

const ROOT = path.resolve(__dirname, "..");
const REMOVED = ["analytics", "analytics/user/[userId]", "apex/chat", "apex/stream", "validate-bundle"];

const sources = readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(ts|tsx)$/.test(file))
  .map((file) => ({ file, text: readFileSync(path.join(ROOT, "src", file), "utf8") }));

describe("removed API routes", () => {
  it.each(REMOVED)("/api/%s has no route file", (route) => {
    for (const ext of ["ts", "tsx", "js"]) {
      expect(existsSync(path.join(ROOT, "src/app/api", route, `route.${ext}`))).toBe(false);
    }
  });

  it("are called from nowhere in the app", () => {
    const callers = sources.filter(({ text }) => /\/api\/(analytics|apex|validate-bundle)\b/.test(text));
    expect(callers.map(({ file }) => file)).toEqual([]);
  });

  it("leaves no route that starts a process on the server", () => {
    const spawning = sources.filter(({ file, text }) => file.startsWith("app/") && /child_process/.test(text));
    expect(spawning.map(({ file }) => file)).toEqual([]);
  });
});
