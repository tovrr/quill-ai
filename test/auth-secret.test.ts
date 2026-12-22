import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAuthSecret } from "@/lib/auth/secret";
import { register } from "@/instrumentation";

afterEach(() => vi.unstubAllEnvs());

describe("BETTER_AUTH_SECRET", () => {
  it("is returned unchanged when set", () => {
    expect(resolveAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: " abc " })).toBe(" abc ");
  });

  it.each([undefined, "", "   "])("is required to serve in production (%j)", (value) => {
    expect(() => resolveAuthSecret({ NODE_ENV: "production", BETTER_AUTH_SECRET: value })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("is not needed by the build, nor in development", () => {
    expect(resolveAuthSecret({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" })).toBeTruthy();
    expect(resolveAuthSecret({ NODE_ENV: "development" })).toBeTruthy();
  });

  it("stops the server start when missing in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(() => register()).toThrow(/BETTER_AUTH_SECRET/);
    vi.stubEnv("BETTER_AUTH_SECRET", "a-secret");
    expect(() => register()).not.toThrow();
  });
});
