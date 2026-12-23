import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const mocks = vi.hoisted(() => ({ values: vi.fn() }));

vi.mock("@/db", () => ({
  db: {
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        mocks.values(row);
        return Object.assign(Promise.resolve(), { returning: async () => [{ id: "m1", partsJson: null }] });
      },
    }),
  },
}));

import { saveMessage } from "@/lib/data/db-helpers";
import { recordModelUsage } from "@/lib/observability/metrics";

const toQuery = (value: unknown) => new PgDialect().sqlToQuery(value as SQL);

beforeEach(() => vi.clearAllMocks());

describe("the date of a saved message", () => {
  it("puts an answer before the user's next message, when there is one", async () => {
    await saveMessage({ chatId: "chat-1", role: "assistant", content: "Answer", answerTo: "question-1" });
    const { sql, params } = toQuery(mocks.values.mock.calls[0][0].createdAt);
    expect(params).toEqual(["chat-1", "question-1"]);
    expect(sql).toContain(`MIN(later."createdAt") - INTERVAL '1 microsecond'`);
    expect(sql).toContain("later.\"role\" = 'user'");
    expect(sql).toContain("CURRENT_TIMESTAMP");
  });

  it("is left to the database for any other message", async () => {
    await saveMessage({ chatId: "chat-1", role: "user", content: "Question" });
    expect(mocks.values.mock.calls[0][0]).not.toHaveProperty("createdAt");
  });
});

describe("the usage of a chat deleted while its answer was running", () => {
  it("is saved with no chat, so that its cost counts", async () => {
    await recordModelUsage({ chatId: "chat-1", route: "/api/chat", feature: "chat", provider: "google", model: "fake" });
    const { sql, params } = toQuery(mocks.values.mock.calls[0][0].chatId);
    expect(sql).toBe('(SELECT "id" FROM "chat" WHERE "id" = $1)');
    expect(params).toEqual(["chat-1"]);
  });
});
