import { beforeEach, expect, it, vi } from "vitest";

// The real queries are built by drizzle; only the HTTP call to Neon is replaced.
const mocks = vi.hoisted(() => ({ sent: [] as { query: string; params: unknown[] }[], rows: [] as unknown[][] }));

vi.mock("@neondatabase/serverless", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@neondatabase/serverless")>()),
  neon: () => {
    const run = async (query: string, params: unknown[]) => {
      mocks.sent.push({ query, params });
      return { rows: mocks.rows, fields: [], rowCount: mocks.rows.length };
    };
    return Object.assign(run, { query: run });
  },
}));

import { getChatImages, listChatImages } from "@/lib/data/db-helpers";

/** The query with each $n replaced by its value, from the keyword on. */
function sentFrom(keyword: string): string {
  expect(mocks.sent).toHaveLength(1);
  const { query, params } = mocks.sent[0];
  return query.slice(query.indexOf(keyword)).replace(/\$(\d+)/g, (_, n: string) => JSON.stringify(params[Number(n) - 1]));
}

beforeEach(() => {
  mocks.sent = [];
  mocks.rows = [];
});

it("lists the latest images of one conversation, without their bytes", async () => {
  mocks.rows = [["f1", "logo.png"]];
  expect(await listChatImages("chat-1", ["image/png", "image/gif"], 10)).toEqual([{ id: "f1", filename: "logo.png" }]);
  expect(sentFrom("where")).toBe(
    'where ("message_file"."chatId" = "chat-1" and "message_file"."mediaType" in ("image/png", "image/gif")) order by "message_file"."createdAt" desc limit 10',
  );
  expect(mocks.sent[0].query).not.toContain("dataBase64");
});

it("reads images only for the owner, and only from the conversation asked for", async () => {
  mocks.rows = [["f1", "image/png", "AAAA"]];
  expect(await getChatImages({ userId: "user-1", chatId: "chat-1", ids: ["f1", "f2"] })).toEqual([
    { id: "f1", mediaType: "image/png", dataBase64: "AAAA" },
  ]);
  expect(sentFrom("inner join")).toBe(
    'inner join "chat" on "message_file"."chatId" = "chat"."id" where ("chat"."userId" = "user-1" and "message_file"."chatId" = "chat-1" and "message_file"."id" in ("f1", "f2"))',
  );
});
