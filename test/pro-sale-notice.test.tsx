import { readFileSync } from "node:fs";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userId: "u1" as string | null, allowed: true, broken: false, queries: [] as string[], rows: [] as string[][] }));

// The real queries, written out with their values in place.
vi.mock("@/db", () => ({
  db: drizzle(async (sql, params) => {
    if (state.broken) throw new Error('relation "pro_sale_notice" does not exist');
    state.queries.push(sql.replace(/\$(\d+)/g, (_, n) => String(params[Number(n) - 1])).replaceAll('"pro_sale_notice".', ""));
    return { rows: state.rows };
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => (state.userId ? { user: { id: state.userId } } : null) } } }));
vi.mock("@/lib/i18n/server", () => ({ getLocaleMessages: async () => ({ locale: "fr" }) }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: state.allowed, retryAfterSeconds: 60 }) }));

import { DELETE, GET, POST } from "@/app/api/me/pro-notice/route";
import { proSaleNotices } from "@/db/schema";
import { ProSaleNoticeView } from "@/components/pricing/ProSaleNotice";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";

const now = "2027-01-11T12:00:00.000Z";
const read = async (answer: Promise<Response>) => {
  const response = await answer;
  return [response.status, ((await response.json()) as { on?: boolean }).on];
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  Object.assign(state, { userId: "u1", allowed: true, broken: false, queries: [], rows: [] });
});

describe("the request to be told", () => {
  it("is read for the signed-in account only", async () => {
    expect(await read(GET())).toEqual([200, false]);
    state.rows = [["u1"]];
    expect(await read(GET())).toEqual([200, true]);
    expect(state.queries[0]).toContain('where "userId" = u1');
  });

  it("keeps the account, the language and the date, without the address", async () => {
    expect(await read(POST())).toEqual([200, true]);
    expect(state.queries).toEqual([
      `insert into "pro_sale_notice" ("userId", "locale", "createdAt") values (u1, fr, ${now}) on conflict ("userId") do update set "locale" = fr`,
    ]);
  });

  it("is deleted for the signed-in account only", async () => {
    expect(await read(DELETE())).toEqual([200, false]);
    expect(state.queries).toEqual(['delete from "pro_sale_notice" where "userId" = u1']);
  });

  it("needs an account", async () => {
    state.userId = null;
    for (const call of [GET, POST, DELETE]) expect((await call()).status).toBe(401);
    expect(state.queries).toEqual([]);
  });

  it("is limited, but can always be taken back", async () => {
    state.allowed = false;
    const refused = await POST();
    expect([refused.status, refused.headers.get("Retry-After")]).toEqual([429, "60"]);
    expect((await DELETE()).status).toBe(200);
  });

  it("answers 503 while the table is missing", async () => {
    state.broken = true;
    for (const call of [GET, POST, DELETE]) expect((await call()).status).toBe(503);
  });
});

describe("the table", () => {
  it("has a script that creates the columns of the schema, and goes with the account", () => {
    const script = readFileSync("src/db/migrations/2026-12-31-pro-sale-notice.sql", "utf8");
    const { columns, foreignKeys } = getTableConfig(proSaleNotices);
    for (const column of columns) expect(script).toContain(`"${column.name}" ${column.getSQLType()}`);
    expect(foreignKeys.map((key) => key.onDelete)).toEqual(["cascade"]);
    expect(script).toContain('REFERENCES "user" ("id") ON DELETE CASCADE');
  });
});

describe("the button", () => {
  const html = (asked: boolean, failed = false, french = true) =>
    renderToStaticMarkup(
      <LocaleProvider messages={french ? FR : null}>
        <ProSaleNoticeView email="ana@example.com" asked={asked} saving={false} failed={failed} onChange={() => {}} />
      </LocaleProvider>,
    );

  it("says what is sent and where, then how to change one's mind", () => {
    expect(html(false)).toMatch(/>Prévenez-moi<.*Un seul e-mail, à ana@example\.com, quand Pro sera en vente\./);
    expect(html(true)).toMatch(/C’est noté\. Nous vous écrirons à ana@example\.com\..*>Ne plus me prévenir</);
    expect(html(false, false, false)).toMatch(/>Notify me<.*One email, to ana@example\.com, when Pro goes on sale\./);
  });

  it("says when the request was not saved", () => {
    expect(html(false, true)).toContain("Votre demande n’a pas été enregistrée. Réessayez.");
    expect(html(false)).not.toContain("enregistrée");
  });
});
