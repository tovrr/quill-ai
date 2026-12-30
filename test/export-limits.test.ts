import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.check }));

import { POST } from "@/app/api/export/zip/route";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";

const send = (files: Record<string, unknown> = { "a.ts": "1" }, address = "1.2.3.4") =>
  POST(
    new NextRequest("http://localhost/api/export/zip", {
      method: "POST",
      headers: { "x-forwarded-for": `${address}, 10.0.0.1` },
      body: JSON.stringify({ artifactType: "react-app", artifactTitle: "x", files }),
    }),
  );
const allowed = { allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 60 };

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
    expect(mocks.check).toHaveBeenCalledExactlyOnceWith({ key: "export-zip:ip:1.2.3.4", max: 30, windowMs: 60_000 });
  });

  it("asks to wait past the limit", async () => {
    mocks.check.mockResolvedValue({ ...allowed, allowed: false, remaining: 0, retryAfterSeconds: 12 });
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(await res.json()).toEqual({ error: "Too many requests. Please retry shortly." });
  });

  it("does not speak of a limit when no counter could answer", async () => {
    mocks.check.mockResolvedValue({ ...allowed, allowed: false, unavailable: true, retryAfterSeconds: 30 });
    const res = await send();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toEqual({ error: LIMIT_UNAVAILABLE_MESSAGE });
  });

  it("takes 200 files, not 201", async () => {
    const files = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`${at}.ts`, ""]));
    expect((await send(files(200))).status).toBe(200);
    const res = await send(files(201));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Too many files (max 200)" });
  });

  it("takes 2 MB, names included, not more", async () => {
    expect((await send({ "a.ts": "é".repeat(999_998) })).status).toBe(200);
    for (const files of [{ "a.ts": "é".repeat(999_999) }, { ["a".repeat(2_000_001)]: "" }]) {
      const res = await send(files);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Total artifact size exceeds the 2 MB limit" });
    }
  });
});
