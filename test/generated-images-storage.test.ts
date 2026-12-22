import { beforeEach, describe, expect, it, vi } from "vitest";

// The real queries are built by drizzle; only the HTTP call to Neon is replaced.
type Query = { query: string; params: unknown[] };
const neon = vi.hoisted(() => ({ sent: [] as { query: string; params: unknown[] }[], batches: 0 }));

vi.mock("@neondatabase/serverless", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@neondatabase/serverless")>()),
  neon: () => {
    const run = (query: string, params: unknown[]) => {
      neon.sent.push({ query, params });
      return Promise.resolve({ rows: [[3]], fields: [], rowCount: 1 });
    };
    return Object.assign(run, {
      query: run,
      transaction: async (queries: Promise<unknown>[]) => {
        neon.batches += 1;
        return Promise.all(queries);
      },
    });
  },
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { getTableConfig } from "drizzle-orm/pg-core";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { messageFiles } from "@/db/schema";
import { MAX_GENERATED_IMAGE_BYTES, generatedImageMarkdown } from "@/lib/chat/generated-images";
import { countSavedImages, countUserMessagesToday, getStoredImageBytes, saveGeneratedImage } from "@/lib/data/db-helpers";

const last = (): Query => neon.sent[neon.sent.length - 1];

beforeEach(() => {
  neon.sent = [];
  neon.batches = 0;
});

describe("saving a generated image", () => {
  it("writes the file and the message that links to it in one transaction", async () => {
    const saved = await saveGeneratedImage({ chatId: "chat-1", prompt: "a cat", mediaType: "image/png", base64: "AAAA" });
    expect(saved.url).toMatch(/^\/api\/files\/img-[0-9a-f-]{36}$/);
    expect(saved.text).toBe(`![a cat](${saved.url})`);
    expect(neon.batches).toBe(1);
    expect(neon.sent).toHaveLength(2);
    expect(neon.sent[0].query).toContain('insert into "message_file"');
    expect(neon.sent[0].params).toEqual(expect.arrayContaining([saved.url.replace("/api/files/", ""), "chat-1", "AAAA", 3]));
    expect(neon.sent[1].query).toContain('insert into "message"');
    expect(neon.sent[1].params).toEqual(expect.arrayContaining(["chat-1", "assistant", saved.text]));
    // The message holds the link, never the image.
    expect(JSON.stringify(neon.sent[1].params)).not.toContain("base64");
  });

  it("refuses an image that /api/files could not serve", async () => {
    const base64 = Buffer.alloc(MAX_GENERATED_IMAGE_BYTES + 1).toString("base64");
    await expect(saveGeneratedImage({ chatId: "c", prompt: "a", mediaType: "image/png", base64 })).rejects.toThrow("too large");
    expect(neon.sent).toHaveLength(0);
  });

  it("is deleted by the database with its conversation", () => {
    const [key] = getTableConfig(messageFiles).foreignKeys;
    expect(key.reference().columns.map((column) => column.name)).toEqual(["chatId"]);
    expect(key.onDelete).toBe("cascade");
  });
});

describe("counting", () => {
  it("counts only generated images of the user", async () => {
    expect(await countSavedImages("user-1")).toBe(3);
    expect(last().query).toContain('"message_file"."id" like');
    expect(last().params).toEqual(["user-1", "img-%"]);
  });

  it("adds up the images of every user, at its size in base64", async () => {
    expect(await getStoredImageBytes()).toBe(4); // The fake database answers 3.
    expect(last().query).toBe('select sum("byteSize") from "message_file" where "message_file"."mediaType" like $1');
    expect(last().params).toEqual(["image/%"]);
  });

  it("leaves image requests out of the daily chat messages", async () => {
    await countUserMessagesToday("user-1");
    expect(last().query).toContain('"message"."id" not like');
    expect(last().params).toContain("img-%");
  });
});

describe("generatedImageMarkdown", () => {
  it("stays one displayable line whatever the prompt contains", () => {
    const text = generatedImageMarkdown("a [big] cat\nin ](x) a hat", "/api/files/img-1");
    expect(text).toBe("![a big cat in (x) a hat](/api/files/img-1)");
    const message = { id: "a1", role: "assistant", parts: [{ type: "text", text }] } as UIMessage;
    expect(renderToStaticMarkup(createElement(RealMessageBubble, { message }))).toContain('<img src="/api/files/img-1"');
  });
});
