import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: { execute: vi.fn(async () => [{ "?column?": 1 }]) } }));

import { fingerprintText, redactErrorMessage } from "@/lib/observability/error-reporting";
import { isProviderOnlyReadinessFailure } from "@/lib/observability/readiness";

// Every token below is fake: made of repeated letters, never a real credential.
const FAKE = "A".repeat(24);

const ok = (name: string) => ({ name, status: "ok" });
const provider = (details: string, status = "down") => ({ name: "provider", status, details });
const expected = (details: string, status?: string) =>
  isProviderOnlyReadinessFailure([ok("database"), ok("auth"), provider(details, status)]);

describe("readiness: Google answers 400 to an invalid key", () => {
  it("reports a Google 400 as a configuration failure", () => {
    expect(expected("provider_probes_failed_google_400_openrouter_unknown")).toBe(false);
    expect(expected("google_probe_failed_400_openrouter_reachable", "degraded")).toBe(false);
  });

  it("still treats a provider outage as expected", () => {
    expect(expected("provider_probes_failed_google_503_openrouter_502")).toBe(true);
    expect(expected("google_probe_failed_unknown_openrouter_reachable", "degraded")).toBe(true);
  });
});

describe("health: the OpenRouter probe needs the key", () => {
  const env = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    process.env.OPENROUTER_API_KEY = `fake-${FAKE}`;
    process.env.HEALTH_PROVIDER_PROBE_CACHE_MS = "0";
  });

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("probes /api/v1/key and reports a rejected key", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { GET } = await import("@/app/api/health/route");

    const res = await GET(new Request("http://localhost/api/health?readiness=1"));
    // The cause is logged, not returned.
    expect(await res.text()).not.toContain("openrouter");
    const logged = JSON.parse(String(warn.mock.calls[0]?.[0])) as {
      checks: Array<{ name: string; status: string; details?: string }>;
    };

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("https://openrouter.ai/api/v1/key");
    const providerCheck = logged.checks.find((check) => check.name === "provider");
    expect(providerCheck?.details).toBe("provider_probes_failed_google_unknown_openrouter_401");
    expect(isProviderOnlyReadinessFailure([ok("database"), ok("auth"), providerCheck!])).toBe(false);
  });
});

describe("redaction: more token prefixes", () => {
  it("masks GitHub refresh tokens and AWS temporary key ids", () => {
    const ghr = `ghr_${FAKE}`;
    const asia = `ASIA${"A".repeat(16)}`;
    const out = redactErrorMessage(`refresh failed for ${ghr}, sts key ${asia}`);
    expect(out).not.toContain(ghr);
    expect(out).not.toContain(asia);
    expect(out).toContain("[secret]");
  });
});

describe("fingerprint keeps dated model names", () => {
  it("keeps two dated models apart", () => {
    expect(fingerprintText("Model claude-3-5-sonnet-20241022 overloaded")).toBe(
      "Model claude-3-5-sonnet-20241022 overloaded",
    );
    expect(fingerprintText("Model gpt-4o-2024-08-06 failed")).not.toBe(fingerprintText("Model gpt-4o-2024-11-20 failed"));
    expect(fingerprintText("models/gemini-2.5-flash-preview-05-20 not found")).toContain("gemini-2.5-flash-preview-05-20");
  });

  it("still replaces ids and numbers around a model name", () => {
    expect(fingerprintText("Run 42 on gpt-4o-2024-08-06 for 7f3c9a1e-1b2c-4d5e-8f90-1234567890ab")).toBe(
      "Run # on gpt-4o-2024-08-06 for #",
    );
  });
});

describe("fingerprint keeps model names with a glued version", () => {
  it("keeps qwen3-8b and qwen3-14b apart", () => {
    expect(fingerprintText("Model qwen3-8b failed")).toBe("Model qwen3-8b failed");
    expect(fingerprintText("Model qwen3-8b failed")).not.toBe(fingerprintText("Model qwen3-14b failed"));
    expect(fingerprintText("qwen/qwen3-8b timed out")).toContain("qwen3-8b");
    expect(fingerprintText("llama3.1-8b down")).not.toBe(fingerprintText("llama3.1-70b down"));
    expect(fingerprintText("gemma2-9b-it down")).toContain("gemma2-9b-it");
  });

  it("still replaces a number that only follows a family name", () => {
    expect(fingerprintText("qwen3 retry 4")).toBe("qwen# retry #");
  });
});
