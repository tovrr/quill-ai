import { inspect } from "node:util";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

// The real settings of src/lib/auth/server.ts, on a database that answers with an error.
const database = vi.hoisted(() => ({ error: null as Error | null }));

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  const failing = async () => {
    throw database.error;
  };
  return {
    drizzleAdapter: () => (options: Parameters<ReturnType<typeof memoryAdapter>>[0]) => ({
      ...memoryAdapter({})(options),
      findOne: failing,
      findMany: failing,
    }),
  };
});
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/account/deletion", () => ({ beforeAccountDeletion: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({ deleteVerificationsOfUser: vi.fn() }));

import { auth } from "@/lib/auth/server";
import { authLogger } from "@/lib/auth/logger";

afterEach(() => vi.restoreAllMocks());

function logged() {
  const lines: unknown[][] = [];
  for (const level of ["error", "warn", "info", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => void lines.push(parts));
  }
  return lines;
}

describe("authLogger", () => {
  // Better Auth logs the first kind as a text and the second as an error object.
  it.each(['select "id" from "users" where column = $1', "select 1 where email = $1"])(
    "writes a failed request as one redacted line: %s",
    async (query) => {
      const lines = logged();
      database.error = new DrizzleQueryError(query, ["ana@example.com"], new Error("timeout"));
      const response = await auth.handler(
        new Request("https://nirlo.app/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://nirlo.app" },
          body: JSON.stringify({ email: "ana@example.com", password: "a-made-up-password" }),
        }),
      );
      expect(response.status).toBe(500);
      const auths = lines.filter(([first]) => String(first).startsWith("[auth]"));
      expect(auths.length).toBeGreaterThan(0);
      expect(auths.every((parts) => parts.length === 1)).toBe(true);
      expect(String(auths)).toContain("Failed query");
      expect(inspect(lines)).not.toMatch(/ana@example|select/);
    },
  );

  it("leaves out the details that are not an error or a text", () => {
    const lines = logged();
    authLogger.log?.("warn", "Invalid id token", { token: "made-up" }, new Error("expired for ana@example.com"));
    expect(lines).toEqual([["[auth] Invalid id token: Error: expired for [email]"]]);
  });
});
