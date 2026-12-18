import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  where: vi.fn(),
  returning: vi.fn(),
}));

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return { ...actual, lt: (column: { name: string }, value: Date) => ({ op: "lt", column: column.name, value }) };
});

vi.mock("@/db", () => ({
  db: {
    delete: () => ({
      where: (condition: unknown) => {
        mocks.where(condition);
        return { returning: mocks.returning };
      },
    }),
  },
}));

import {
  AGENT_ACTIONS_RETENTION_DAYS,
  agentActionsCutoff,
  purgeOldAgentActions,
} from "@/lib/data/agent-actions";

const NOW = new Date("2026-12-18T12:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("agent action log retention", () => {
  it("keeps 90 days", () => {
    expect(AGENT_ACTIONS_RETENTION_DAYS).toBe(90);
    expect(agentActionsCutoff(NOW).toISOString()).toBe("2026-09-19T12:00:00.000Z");
  });

  it("deletes the rows created before the cutoff and returns how many", async () => {
    mocks.returning.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    await expect(purgeOldAgentActions(NOW)).resolves.toBe(2);
    expect(mocks.where).toHaveBeenCalledWith({ op: "lt", column: "createdAt", value: agentActionsCutoff(NOW) });
  });

  it("returns null and logs the error name only when the delete fails", async () => {
    const error = new Error('relation "agent_action_log" does not exist, value secret-xyz');
    mocks.returning.mockRejectedValue(error);
    await expect(purgeOldAgentActions(NOW)).resolves.toBeNull();
    const logged = vi.mocked(console.warn).mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("agent_action_log.purge_failed");
    expect(logged).not.toContain("secret-xyz");
  });
});
