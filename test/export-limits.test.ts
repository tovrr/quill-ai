import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.check }));

import { POST } from "@/app/api/export/zip/route";
import { PROJECT_MAX_BYTES } from "@/lib/builder/project-limits";
import { pullRepoFiles } from "@/lib/integrations/github-app";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";

const send = (files: Record<string, unknown> = { "a.ts": "1" }, address = "1.2.3.4", asScript = false) =>
  POST(
    new NextRequest("http://localhost/api/export/zip", {
      method: "POST",
      headers: { "x-forwarded-for": `${address}, 10.0.0.1` },
      body: JSON.stringify({ artifactType: "react-app", artifactTitle: "x", files, asScript }),
    }),
  );
const allowed = { allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 60 };

describe("POST /api/export/zip", () => {
  beforeEach(() => {
    mocks.check.mockReset().mockResolvedValue(allowed);
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("gives a guest a ZIP, counted for their address", async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ key: "export-zip:ip:1.2.3.4", max: 10, windowMs: 60_000 });
  });

  it("asks to wait past the limit", async () => {
    mocks.check.mockResolvedValue({ ...allowed, allowed: false, remaining: 0, retryAfterSeconds: 12 });
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(await res.json()).toEqual({ error: "Too many exports in a row. Please try again in a minute." });
  });

  it("does not speak of a limit when no counter could answer", async () => {
    mocks.check.mockResolvedValue({ ...allowed, allowed: false, unavailable: true, retryAfterSeconds: 30 });
    const res = await send();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toEqual({ error: LIMIT_UNAVAILABLE_MESSAGE });
  });

  it("counts the setup script in the same limits", async () => {
    expect((await send({ "a.ts": "1" }, "1.2.3.4", true)).headers.get("content-type")).toContain("text/plain");
    expect(mocks.check.mock.calls[0][0].key).toBe("export-zip:ip:1.2.3.4");
    expect((await send({ "a.ts": "a".repeat(2_500_000) }, "1.2.3.4", true)).status).toBe(400);
  });

  it("takes 200 files, not 201", async () => {
    const files = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`${at}.ts`, ""]));
    expect((await send(files(200))).status).toBe(200);
    const res = await send(files(201));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Too many files (max 200)" });
  });

  it("takes a project imported at the limit, and refuses one past it", async () => {
    // The import takes 8 files of 256 KB and skips the ninth.
    const file = "a".repeat(256 * 1024);
    const path = (at: number) => `src/${"long-folder-name/".repeat(50)}${at}.ts`;
    const tree = Array.from({ length: 9 }, (_, at) => ({ path: path(at), type: "blob", sha: `${at}`, size: file.length }));
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.includes("/branches/")
          ? { commit: { commit: { tree: { sha: "t" } } } }
          : url.includes("/git/trees/")
            ? { tree }
            : { content: Buffer.from(file).toString("base64"), encoding: "base64", size: file.length },
      ),
    );
    const pulled = await pullRepoFiles("token", "a/b", "main").finally(() => vi.unstubAllGlobals());
    if (!pulled.ok) throw new Error(pulled.error);
    expect(Object.keys(pulled.files)).toHaveLength(8);
    expect(Object.values(pulled.files).join("")).toHaveLength(PROJECT_MAX_BYTES);
    expect((await send(pulled.files)).status).toBe(200);

    const res = await send({ ...pulled.files, "more.ts": "é".repeat(110_000) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Total artifact size exceeds the 2 MB limit" });
  });

  it("counts the names", async () => {
    expect((await send({ ["a".repeat(2_500_000)]: "" })).status).toBe(400);
  });
});
