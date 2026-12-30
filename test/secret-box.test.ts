import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/auth/secret-box";

const setKeys = (dedicated: string, auth: string) => {
  vi.stubEnv("MCP_OAUTH_ENCRYPTION_KEY", dedicated);
  vi.stubEnv("BETTER_AUTH_SECRET", auth);
};

beforeEach(() => setKeys("", "auth-made-up"));
afterEach(() => vi.unstubAllEnvs());

describe("secret box keys", () => {
  it("still opens a value sealed before the dedicated key was set", () => {
    const sealed = encryptSecret("value");
    setKeys("dedicated-made-up", "auth-made-up");
    expect(decryptSecret(sealed)).toBe("value");
  });

  it("seals with the dedicated key once it is set", () => {
    setKeys("dedicated-made-up", "auth-made-up");
    const sealed = encryptSecret("value");
    setKeys("dedicated-made-up", "another-auth");
    expect(decryptSecret(sealed)).toBe("value");
    setKeys("", "auth-made-up");
    expect(() => decryptSecret(sealed)).toThrow();
  });

  it("refuses a value that neither key opens, a changed one, and a missing key", () => {
    const sealed = encryptSecret("value");
    setKeys("dedicated-made-up", "another-auth");
    expect(() => decryptSecret(sealed)).toThrow();

    setKeys("", "auth-made-up");
    const parts = sealed.split(":");
    parts[3] = Buffer.from("other").toString("base64");
    expect(() => decryptSecret(parts.join(":"))).toThrow();

    setKeys("", " ");
    expect(() => encryptSecret("value")).toThrow("oauth_secret_missing");
  });
});
