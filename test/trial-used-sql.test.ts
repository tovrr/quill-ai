import { beforeEach, describe, expect, it, vi } from "vitest";

// The SQL is built by the real drizzle; only sending it is replaced.
const batch = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());

vi.mock("@/db", async (importOriginal) => {
  const { db } = await importOriginal<typeof import("@/db")>();
  return { db: { select: db.select.bind(db), insert: db.insert.bind(db), delete: db.delete.bind(db), batch } };
});
vi.mock("@/lib/observability/rate-limit-postgres", () => ({ readCounterQuery: read }));

import { deleteUserById, isTrialUsed, keepTrialUsedQuery } from "@/lib/data/db-helpers";

type Query = { toSQL(): { sql: string; params: unknown[] } };
/** A statement with its parameters written in place. */
const written = (query: Query) => {
  const { sql, params } = query.toSQL();
  return sql.replace(/\$(\d+)/g, (_, n) => JSON.stringify(params[Number(n) - 1]));
};

beforeEach(() => {
  batch.mockReset();
  read.mockReset();
});

describe("the SQL behind one trial per address", () => {
  it("keeps the key for 364 days, only for an account that has had the trial", () => {
    const text = written(keepTrialUsedQuery("u1", "trial-used:abc"));
    expect(text).toMatch(/^insert into "rate_limit_counter" /);
    expect(text).toContain(`"trial-used:abc"::text as "key"`);
    expect(text).toContain(`now() + 364::int * interval '1 day' as "resetAt"`);
    expect(text).toContain(`from "user_entitlement" where ("user_entitlement"."userId" = "u1" and "user_entitlement"."trialStartedAt" is not null)`);
    expect(text).toContain(`on conflict ("key") do update set "resetAt" = excluded."resetAt"`);
  });

  it("keeps it in the transaction that deletes the account, before the deletion", async () => {
    await deleteUserById("u1", "trial-used:abc");
    expect(batch).toHaveBeenCalledOnce();
    const [keep, remove, ...others] = batch.mock.calls[0][0] as Query[];
    expect(written(keep)).toBe(written(keepTrialUsedQuery("u1", "trial-used:abc")));
    expect(written(remove)).toBe(`delete from "user" where "user"."id" = "u1"`);
    expect(others).toHaveLength(0);
  });

  it("reads that key, and does not hide a database error", async () => {
    read.mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 1 }]).mockRejectedValueOnce(new Error("database down"));
    expect(await isTrialUsed("trial-used:abc")).toBe(false);
    expect(await isTrialUsed("trial-used:abc")).toBe(true);
    await expect(isTrialUsed("trial-used:abc")).rejects.toThrow("database down");
    expect(read).toHaveBeenCalledWith("trial-used:abc");
  });
});
