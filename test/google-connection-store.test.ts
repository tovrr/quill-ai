import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ row: undefined as Record<string, unknown> | undefined }));

// One row, kept as the database would keep it.
vi.mock("@/db", () => ({
  db: {
    query: { googleConnections: { findFirst: async () => store.row } },
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            store.row = { ...store.row, ...values };
            return [store.row];
          },
        }),
      }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => ({
        returning: async () => {
          store.row = { ...values };
          return [store.row];
        },
      }),
    }),
  },
}));

import { encryptSecret } from "@/lib/auth/secret-box";
import { getGoogleConnectionByUserId, upsertGoogleConnection } from "@/lib/data/db-helpers";

beforeEach(() => {
  vi.stubEnv("MCP_OAUTH_ENCRYPTION_KEY", "a-key-made-up-for-this-test");
  store.row = undefined;
});

describe("stored Google connection", () => {
  it.each([
    ["plain", (value: string) => value],
    ["encrypted", encryptSecret],
  ])("reads %s tokens", async (_name, save) => {
    store.row = { userId: "u1", accessToken: save("access"), refreshToken: save("refresh") };
    expect(await getGoogleConnectionByUserId("u1")).toMatchObject({ accessToken: "access", refreshToken: "refresh" });
  });

  it("reads a connection without a refresh token", async () => {
    store.row = { userId: "u1", accessToken: "access", refreshToken: null };
    expect(await getGoogleConnectionByUserId("u1")).toMatchObject({ accessToken: "access", refreshToken: null });
  });

  it("asks to connect again when the tokens cannot be read, and the new ones replace them", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.row = { userId: "u1", accessToken: encryptSecret("access"), refreshToken: encryptSecret("refresh") };
    vi.stubEnv("MCP_OAUTH_ENCRYPTION_KEY", "another-key");
    expect(await getGoogleConnectionByUserId("u1")).toBeUndefined();
    expect(warn).toHaveBeenCalledWith('{"event":"google_connection_unreadable"}');
    warn.mockRestore();

    await upsertGoogleConnection({ userId: "u1", accessToken: "new-access", refreshToken: "new-refresh" });
    expect(await getGoogleConnectionByUserId("u1")).toMatchObject({ accessToken: "new-access", refreshToken: "new-refresh" });
  });

  it("keeps the refresh token when Google renews the access only", async () => {
    await upsertGoogleConnection({ userId: "u1", accessToken: "access", refreshToken: "refresh" });
    await upsertGoogleConnection({ userId: "u1", accessToken: "access-2" });
    expect(await getGoogleConnectionByUserId("u1")).toMatchObject({ accessToken: "access-2", refreshToken: "refresh" });
  });
});
