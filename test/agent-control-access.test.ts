import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rows: vi.fn(), resolve: vi.fn() }));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: mocks.rows }) }) }) } }));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: mocks.resolve }));

import { canControlAgents } from "@/lib/agent/control-access";

beforeEach(() => {
  mocks.rows.mockResolvedValue([{ email: "ana@example.com" }]);
});

it("follows the plan of the account, its trial and its e-mail included", async () => {
  mocks.resolve.mockResolvedValue({ canUsePaidModes: true, source: "db" });
  expect(await canControlAgents("u1")).toBe(true);
  expect(mocks.resolve).toHaveBeenCalledWith({ userId: "u1", email: "ana@example.com" });
  mocks.resolve.mockResolvedValue({ canUsePaidModes: false, source: "db" });
  expect(await canControlAgents("u1")).toBe(false);
});

it("does not take a plan that could not be read for Free", async () => {
  mocks.resolve.mockResolvedValue({ canUsePaidModes: false, source: "env" });
  await expect(canControlAgents("u1")).rejects.toThrow();
});
