import { beforeEach, describe, expect, it, vi } from "vitest";

// The real queries are built by drizzle; only the HTTP call to Neon is replaced.
const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  sent: [] as string[],
  file: null as null | { id: string; owner: string },
}));

vi.mock("@neondatabase/serverless", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@neondatabase/serverless")>()),
  neon: () => {
    const run = async (query: string, params: unknown[]) => {
      mocks.sent.push(query);
      const { file } = mocks;
      if (!file || !params.includes(file.id)) return { rows: [], fields: [], rowCount: 0 };
      if (query.includes("dataBase64")) {
        return { rows: [[file.id, "chat-1", "image/png", "generated-image", 3, "AAAA", null]], fields: [], rowCount: 1 };
      }
      const rows = params.includes(file.owner) ? [[file.id]] : [];
      return { rows, fields: [], rowCount: rows.length };
    };
    return Object.assign(run, { query: run });
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => (mocks.userId ? { user: { id: mocks.userId } } : null) } },
}));

import { GET } from "@/app/api/files/[fileId]/route";

const get = (headers: Record<string, string> = {}) =>
  GET(new Request("http://localhost/api/files/img-1", { headers }), { params: Promise.resolve({ fileId: "img-1" }) });
const readBytes = () => mocks.sent.some((query) => query.includes("dataBase64"));

beforeEach(() => {
  mocks.userId = "owner";
  mocks.sent = [];
  mocks.file = { id: "img-1", owner: "owner" };
});

describe("/api/files/[fileId]: who can read a file", () => {
  it("sends it to the owner of the conversation", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer()).toString("base64")).toBe("AAAA");
  });

  it.each([{}, { "If-None-Match": '"img-1"' }])("refuses a guest, without asking the database (%o)", async (headers) => {
    mocks.userId = null;
    const res = await get(headers);
    expect(res.status).toBe(401);
    expect(mocks.sent).toHaveLength(0);
  });

  it.each([{}, { "If-None-Match": '"img-1"' }])("refuses another account, without reading the file (%o)", async (headers) => {
    mocks.userId = "someone-else";
    const res = await get(headers);
    expect(res.status).toBe(404);
    expect(mocks.sent[0]).toContain('"chat"."userId" =');
    expect(readBytes()).toBe(false);
  });
});

describe("/api/files/[fileId]: copy kept by the browser", () => {
  it("must be confirmed before every display", async () => {
    const res = await get();
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    expect(res.headers.get("etag")).toBe('"img-1"');
  });

  it.each(['"img-1"', 'W/"img-1"', '"other", "img-1"'])("is confirmed without reading the file again (%s)", async (value) => {
    const res = await get({ "If-None-Match": value });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    expect(readBytes()).toBe(false);
  });

  it("is refused once the conversation is deleted", async () => {
    mocks.file = null;
    const res = await get({ "If-None-Match": '"img-1"' });
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
