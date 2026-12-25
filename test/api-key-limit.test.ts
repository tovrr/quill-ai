import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_AGENT_KEYS } from "@/lib/agent/key-limit";

const mocks = vi.hoisted(() => ({ keys: [] as { id: string }[], values: vi.fn() }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => ({ user: { id: "u1" } }) } } }));
vi.mock("@/db", () => ({
  db: {
    query: { userApiKeys: { findMany: async () => mocks.keys } },
    insert: () => ({ values: async (row: unknown) => mocks.values(row) }),
  },
}));

import { POST } from "@/app/api/user/api-key/route";

const create = () => POST(new Request("https://nirlo.app/api/user/api-key", { method: "POST", body: '{"label":" Laptop "}' }) as never);

beforeEach(() => vi.clearAllMocks());

describe("POST /api/user/api-key", () => {
  it("gives the key once, and keeps only its hash", async () => {
    mocks.keys = [];
    const response = await create();
    const { key } = (await response.json()) as { key: string };
    expect(response.status).toBe(201);
    expect(key).toMatch(/^qak_[0-9a-f]{64}$/);
    expect(mocks.values).toHaveBeenCalledWith({ userId: "u1", label: "Laptop", keyHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(JSON.stringify(mocks.values.mock.calls)).not.toContain(key);
  });

  it("refuses one key too many", async () => {
    mocks.keys = Array.from({ length: MAX_AGENT_KEYS }, (_, i) => ({ id: `k${i}` }));
    expect((await create()).status).toBe(409);
    expect(mocks.values).not.toHaveBeenCalled();
  });
});
