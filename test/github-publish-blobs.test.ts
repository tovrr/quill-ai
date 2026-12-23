import { afterEach, expect, it, vi } from "vitest";
import { publishFilesAsPullRequest } from "@/lib/integrations/github-app";

afterEach(() => vi.unstubAllGlobals());

it("sends text as utf-8 and images as base64 to GitHub", async () => {
  const blobs: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/git/blobs")) blobs.push(JSON.parse(String(init?.body)));
    return Response.json({ sha: "s", commit: { sha: "c", commit: { tree: { sha: "t" } } }, html_url: "u", number: 1 });
  });
  const files = { "a.txt": "é", "public/images/a.png": Buffer.from([137, 80, 0, 255]) };
  expect((await publishFilesAsPullRequest("test", "a/b", "main", "n", files, "m", "t", "b")).ok).toBe(true);
  expect(blobs).toEqual([
    { content: "é", encoding: "utf-8" },
    { content: "iVAA/w==", encoding: "base64" },
  ]);
});
