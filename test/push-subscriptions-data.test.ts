import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => [] as string[]);

// The real queries, written out with their values in place, on a database that holds nothing.
vi.mock("@/db", () => ({
  db: drizzle(async (sql, params) => {
    queries.push(sql.replace(/\$(\d+)/g, (_, n) => String(params[Number(n) - 1])).replaceAll('"push_subscription".', ""));
    return { rows: [] };
  }),
}));

import { deletePushSubscription, listPushTargets, refreshPushSubscription, savePushSubscription } from "@/lib/data/push-subscriptions";

const now = "2026-12-29T12:00:00.000Z";
const own = `("endpoint" = e1 and "sessionId" in (select "id" from "session" where "session"."userId" = u1))`;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  queries.length = 0;
});

it("signing out after signing in again ends the alerts: the browser follows the session in use", async () => {
  expect(await refreshPushSubscription("e1", "u1", "s2", "fr")).toBe(false);
  expect(queries).toEqual([`update "push_subscription" set "sessionId" = s2, "locale" = fr where ${own} returning "endpoint"`]);
});

it("only the user's own browser can be turned off", async () => {
  await deletePushSubscription("e1", "u1");
  expect(queries).toEqual([`delete from "push_subscription" where ${own}`]);
});

it("a browser that turns the alerts on for another account leaves the first one", async () => {
  await savePushSubscription({ endpoint: "e1", p256dh: "p", auth: "a" }, "s2", "en");
  expect(queries[0]).toContain(`on conflict ("endpoint") do update set "sessionId" = s2, "p256dh" = p, "auth" = a, "locale" = en`);
});

it("alerts go to the devices of the user, never to one whose session has expired", async () => {
  await listPushTargets("u1");
  expect(queries[0]).toContain(`inner join "session" on "session"."id" = "sessionId"`);
  expect(queries[0]).toContain(`where ("session"."userId" = u1 and "session"."expiresAt" > ${now})`);
});
