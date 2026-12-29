import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: "u0",
  insert: vi.fn(),
  embedBatch: vi.fn(async (texts: string[]) => texts.map(() => [0])),
  embedText: vi.fn(async () => [0]),
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => ({ user: { id: mocks.userId } }) } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/rag/embed", () => ({ embedBatch: mocks.embedBatch, embedText: mocks.embedText }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: async () => [] }));
vi.mock("@/db", () => ({
  db: {
    insert: () => ({ values: (row: unknown) => (mocks.insert(row), { returning: async () => [{ id: "d1" }] }) }),
    update: () => ({ set: () => ({ where: async () => {} }) }),
    delete: () => ({ where: async () => {} }),
  },
}));

import { POST as ingest } from "@/app/api/rag/ingest/route";
import { POST as search } from "@/app/api/rag/search/route";
import { RAG_LIMITS } from "@/lib/rag/limits";

const request = (body: object) => new Request("http://localhost/api/rag", { method: "POST", body: JSON.stringify(body) });

let user = 0;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = `reader-${++user}`;
});

describe.each([
  { name: "ingest", post: ingest, body: { title: "Notes", content: "Hello" }, perDay: RAG_LIMITS.ingestPerDay, ok: 201, embed: mocks.embedBatch, long: { title: "Notes", content: "a".repeat(RAG_LIMITS.documentChars + 1) } },
  { name: "search", post: search, body: { query: "Hello" }, perDay: RAG_LIMITS.searchPerDay, ok: 200, embed: mocks.embedText, long: { query: "a".repeat(RAG_LIMITS.queryChars + 1) } },
])("/api/rag/$name", ({ post, body, perDay, ok, embed, long }) => {
  it("answers up to its daily limit, counted per account", async () => {
    for (let i = 0; i < perDay; i += 1) expect((await post(request(body))).status).toBe(ok);
    const refused = await post(request(body));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(embed).toHaveBeenCalledTimes(perDay);
    mocks.userId = `reader-${++user}`;
    expect((await post(request(body))).status).toBe(ok);
  });

  it("refuses a text that is too long, before embedding it", async () => {
    expect((await post(request(long))).status).toBe(413);
    expect(embed).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("answers with a fixed text when embedding fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    embed.mockRejectedValueOnce(new Error("raw provider text"));
    const res = await post(request(body));
    expect([res.status, await res.json()]).toEqual([500, { error: "Embedding failed" }]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("raw provider text");
  });
});

it("cuts a document title at 255 characters", async () => {
  await ingest(request({ title: "t".repeat(300), content: "Hello" }));
  expect(mocks.insert.mock.calls[0][0]).toMatchObject({ title: "t".repeat(255) });
});
