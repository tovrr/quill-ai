import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user-test" } }) } },
}));
// These routes are closed while the pages say "coming soon" (test/extensions-closed.test.ts).
// Their checks must still hold on the day they open.
vi.mock("@/lib/extensions/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/extensions/availability")>()),
  EXTENSIONS_OPEN: { mcp: true, skills: true },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/db-helpers", () => ({ getUserSkills: vi.fn(), installUserSkill: vi.fn() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));

import { POST } from "@/app/api/skills/route";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/skills", () => {
  it("answers malformed JSON with 400 and reports no server error", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"skillId": [secret body',
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON" });
    await Promise.resolve();
    const lines = vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("server.error"))).toBe(false);
  });

  it("answers a client abort with 499 and reports no server error", async () => {
    const req = new NextRequest("http://localhost/api/skills", { method: "POST", body: "{}" });
    Object.defineProperty(req, "json", {
      value: () => Promise.reject(new DOMException("This operation was aborted", "AbortError")),
    });
    const res = await POST(req);
    expect(res.status).toBe(499);
    await Promise.resolve();
    const lines = vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("server.error"))).toBe(false);
  });
});
