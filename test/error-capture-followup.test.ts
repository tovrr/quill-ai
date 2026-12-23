import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void task() };
});

import { buildServerErrorRecord, fingerprintText, redactErrorMessage } from "@/lib/observability/error-reporting";
import { isProviderOnlyReadinessFailure } from "@/lib/observability/readiness";
import { isClientAbort, readJsonBody } from "@/lib/observability/read-json-body";
import { POST as exportZip } from "@/app/api/export/zip/route";

// Every token below is fake: made of repeated letters, never a real credential.
const FAKE = "A".repeat(24);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("health readiness: what counts as expected", () => {
  const ok = (name: string) => ({ name, status: "ok" });
  const down = (name: string) => ({ name, status: "down" });

  it("is expected only when the provider is the sole failing check", () => {
    expect(isProviderOnlyReadinessFailure([ok("database"), ok("auth"), down("provider")])).toBe(true);
    expect(isProviderOnlyReadinessFailure([ok("database"), ok("auth"), { name: "provider", status: "degraded" }])).toBe(
      true,
    );
  });

  it("reports a database outage or a missing auth setting", () => {
    expect(isProviderOnlyReadinessFailure([down("database"), ok("auth"), ok("provider")])).toBe(false);
    expect(isProviderOnlyReadinessFailure([ok("database"), down("auth"), ok("provider")])).toBe(false);
    expect(isProviderOnlyReadinessFailure([down("database"), ok("auth"), down("provider")])).toBe(false);
    expect(isProviderOnlyReadinessFailure([ok("database"), ok("auth"), ok("provider")])).toBe(false);
  });

  it("reports a missing or rejected provider key, which is our configuration", () => {
    const provider = (details: string) => ({ name: "provider", status: "down", details });
    expect(isProviderOnlyReadinessFailure([ok("database"), ok("auth"), provider("missing_provider_env")])).toBe(false);
    expect(
      isProviderOnlyReadinessFailure([
        ok("database"),
        ok("auth"),
        provider("provider_probes_failed_google_401_openrouter_403"),
      ]),
    ).toBe(false);
    expect(
      isProviderOnlyReadinessFailure([
        ok("database"),
        ok("auth"),
        provider("provider_probes_failed_google_503_openrouter_unknown"),
      ]),
    ).toBe(true);
  });
});

describe("malformed request bodies are the client's mistake", () => {
  const request = (body: string) =>
    new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body });

  it("refuses malformed JSON and non-object bodies", async () => {
    for (const body of ["{not json", "null", "[1,2]"]) {
      expect(await readJsonBody(request(body))).toMatchObject({ ok: false, status: 400, error: "invalid_json" });
    }
    expect(await readJsonBody(request('{"a":1}'))).toEqual({ ok: true, body: { a: 1 } });
  });

  it('treats a body that says "aborted" as malformed JSON, not as an abort', async () => {
    for (const body of ["aborted", '{"a": aborted}']) {
      expect(await readJsonBody(request(body)), body).toMatchObject({ ok: false, status: 400, error: "invalid_json" });
    }
    expect(isClientAbort(new SyntaxError("Unexpected token 'a', \"aborted\" is not valid JSON"))).toBe(false);
  });

  it("answers a client abort with 499", async () => {
    const req = request("{}");
    Object.defineProperty(req, "json", {
      value: () => Promise.reject(new DOMException("This operation was aborted", "AbortError")),
    });
    expect(await readJsonBody(req)).toMatchObject({ ok: false, status: 499, error: "client_aborted" });
  });

  it("answers 499 on /api/export/zip when the client aborts, without reporting a server error", async () => {
    const req = new NextRequest("http://localhost/api/export/zip", { method: "POST", body: "{}" });
    Object.defineProperty(req, "json", {
      value: () => Promise.reject(new DOMException("This operation was aborted", "AbortError")),
    });
    const res = await exportZip(req);
    expect(res.status).toBe(499);
    await Promise.resolve();
    const lines = vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("server.error"))).toBe(false);
  });

  it("answers 400 on /api/export/zip without reporting a server error", async () => {
    const res = await exportZip(
      new NextRequest("http://localhost/api/export/zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{broken",
      }),
    );
    expect(res.status).toBe(400);
    await Promise.resolve();
    const lines = vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("server.error"))).toBe(false);
  });
});

describe("fingerprint ignores ids", () => {
  it("gives one fingerprint for one bug seen with different UUIDs or ids", () => {
    const a = buildServerErrorRecord({
      source: "route",
      route: "/api/x",
      error: new Error("Chat 3f2b8c1e-1a2b-4c3d-8e9f-0123456789ab not found"),
    });
    const b = buildServerErrorRecord({
      source: "route",
      route: "/api/x",
      error: new Error("Chat 9a8b7c6d-5e4f-4a3b-9c2d-abcdefabcdef not found"),
    });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(fingerprintText("Run V1StGXR8_Z5jdHi6B failed")).toBe(fingerprintText("Run k3Lm9QpX2rT7uVw4Y failed"));
    expect(fingerprintText("Chat # not found")).not.toBe(fingerprintText("Skill # not found"));
    expect(fingerprintText("column user_2fa_enabled missing")).not.toBe(
      fingerprintText("column api_v2_tokens_x missing"),
    );
  });
});

describe("redaction of the remaining secret shapes", () => {
  it("removes a JWT whose payload is longer than 512 characters, and long hex", () => {
    const payload = "eyJ" + "B".repeat(900);
    const out = redactErrorMessage(`token eyJhbGciOiJIUzI1NiJ9.${payload}.${"C".repeat(40)} rejected`);
    expect(out).not.toContain("BBBB");
    expect(out).toContain("[token]");
    expect(redactErrorMessage(`digest ${"ab".repeat(400)} bad`)).toBe("digest [hex] bad");
  });

  it("removes provider token prefixes", () => {
    for (const secret of [`ya29.${FAKE}`, `GOCSPX-${FAKE}`, `ghu_${FAKE}`, "AKIAAAAAAAAAAAAAAAAA"]) {
      const out = redactErrorMessage(`upstream said ${secret} is invalid`);
      expect(out, secret).not.toContain(FAKE);
      expect(out, secret).not.toContain("AKIAAAAA");
    }
  });

  it("removes values after DATABASE_PASSWORD= and session_token=", () => {
    const out = redactErrorMessage(`env DATABASE_PASSWORD=${FAKE} and session_token=${FAKE}`);
    expect(out).not.toContain(FAKE);
    expect(out).toContain("DATABASE_PASSWORD=[redacted]");
    expect(out).toContain("session_token=[redacted]");
  });

  it("drops the SQL of a failed query that is not at the start of the message", () => {
    const record = buildServerErrorRecord({
      source: "route",
      route: "/api/x",
      error: new Error("Error: Failed query: select * from notes where body = 'my private note'\nparams: 1"),
    });
    expect(record.message).not.toContain("private");
    expect(record.message).not.toContain("select");
  });
});
