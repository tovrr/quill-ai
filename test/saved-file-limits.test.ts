import { beforeEach, describe, expect, it, vi } from "vitest";

// The real queries are built by drizzle; only the HTTP call to Neon is replaced.
const neon = vi.hoisted(() => ({
  sent: [] as { query: string; params: unknown[] }[],
  /** What the database answers: whether the files fit, and the bytes the account already has. */
  fits: true,
  bytes: 0,
}));

vi.mock("@neondatabase/serverless", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@neondatabase/serverless")>()),
  neon: () => {
    const run = async (query: string, params: unknown[]) => {
      neon.sent.push({ query, params });
      if (query.includes('INSERT INTO "message_file"')) return { rows: neon.fits ? [{ id: "f" }] : [], fields: [] };
      if (query.includes('AS "bytes"')) return { rows: [{ bytes: String(neon.bytes) }], fields: [] };
      if (query.startsWith("select")) return { rows: [], fields: [] };
      const parts = params.find((param) => String(param).startsWith('"['));
      return { rows: [["m1", "c1", "user", "", parts ? JSON.parse(String(parts)) : null, null]], fields: [] };
    };
    return Object.assign(run, { query: run, transaction: async (queries: Promise<unknown>[]) => Promise.all(queries) });
  },
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { CHAT_INCOMPLETE_TEXT, withoutNotices } from "@/lib/agent/incomplete-answer";
import { prepareAttachments } from "@/lib/chat/attachments";
import { isUnsavedFilesText, SAVED_FILE_LIMITS, unsavedFilesText } from "@/lib/chat/saved-files";
import { saveMessage } from "@/lib/data/db-helpers";
import { FR } from "@/lib/i18n/fr";
import { answerText } from "@/lib/i18n/system-texts";

const fileOwner = { userId: "u1", maxBytes: SAVED_FILE_LIMITS.free };
const file = (url: string, filename = "a.pdf") => ({ type: "file", mediaType: "application/pdf", filename, url });
const data = (text: string) => `data:application/pdf;base64,${Buffer.from(text).toString("base64")}`;
const save = (parts: unknown[], owner: typeof fileOwner | undefined = fileOwner) =>
  saveMessage({ chatId: "c1", role: "user", content: "Read", parts, fileOwner: owner });
const inserts = () => neon.sent.filter(({ query }) => query.includes('INSERT INTO "message_file"'));

beforeEach(() => {
  neon.sent = [];
  neon.fits = true;
  neon.bytes = 0;
});

describe("files of a message", () => {
  it("are saved together and replaced by their address", async () => {
    const saved = await save([file(data("one")), { type: "text", text: "Read" }, file(data("three"), "b.pdf")]);
    expect(saved.unsavedFiles).toBeNull();
    expect(inserts()).toHaveLength(1);
    // The size of both, against the limit of the account and the one of all accounts.
    expect(inserts()[0].params).toEqual(expect.arrayContaining(["u1", "img-%", 8, SAVED_FILE_LIMITS.free, 500_000_000]));
    expect(saved.partsJson).toEqual([
      file(expect.stringMatching(/^\/api\/files\/[0-9a-f-]{36}$/) as never),
      { type: "text", text: "Read" },
      file(expect.stringMatching(/^\/api\/files\/[0-9a-f-]{36}$/) as never, "b.pdf"),
    ]);
  });

  it.each([
    ["account", SAVED_FILE_LIMITS.free - 2],
    ["all", 0],
  ])("keep only their name when they do not fit: %s", async (reason, bytes) => {
    neon.fits = false;
    neon.bytes = bytes;
    const saved = await save([file(data("one")), { type: "text", text: "Read" }]);
    expect(saved.unsavedFiles).toBe(reason);
    expect(saved.partsJson).toEqual([file(""), { type: "text", text: "Read" }]);
  });

  it("are not saved without an owner", async () => {
    const saved = await saveMessage({ chatId: "c1", role: "user", content: "Read", parts: [file(data("one"))] });
    expect(saved.unsavedFiles).toBe("all");
    expect(saved.partsJson).toEqual([file("")]);
    expect(inserts()).toHaveLength(0);
  });

  it.each([
    ["data:text/csv;charset=utf-8;base64,YSxi", "YSxi", "text/csv"],
    ["data:text/plain,a%2Cb", "YSxi", "text/plain"],
    [" DATA:text/plain;base64,YSxi", "YSxi", "text/plain"],
  ])("never stay in the message, however they are written: %s", async (url, base64, mediaType) => {
    const saved = await save([{ type: "file", url }]);
    expect(inserts()[0].params).toEqual(expect.arrayContaining([base64, mediaType, 3]));
    expect(JSON.stringify(saved.partsJson)).not.toMatch(/data:/i);
  });

  it("already saved are left as they are", async () => {
    const parts = [file("/api/files/f1"), file("https://example.test/a.pdf")];
    const saved = await save(parts);
    expect(saved.partsJson).toEqual(parts);
    expect(saved.unsavedFiles).toBeNull();
    expect(inserts()).toHaveLength(0);
  });
});

describe("the note under the answer", () => {
  const notes = [unsavedFilesText("account", SAVED_FILE_LIMITS.free), unsavedFilesText("account", SAVED_FILE_LIMITS.pro), unsavedFilesText("all", 0)];

  it("says the limit", () => {
    expect(notes[0]).toContain("your limit of 20 MB");
    expect(notes[1]).toContain("your limit of 100 MB");
  });

  it("is saved as a part of its own", async () => {
    const saved = await saveMessage({ chatId: "c1", role: "assistant", content: "Done", note: notes[0] });
    expect(saved.partsJson).toEqual([{ type: "text", text: "Done" }, { type: "text", text: notes[0] }]);
  });

  it.each(notes)("is shown in French and not sent to the model: %s", (note) => {
    expect(isUnsavedFilesText(note)).toBe(true);
    expect(answerText(FR, note)).toMatch(/^Vos fichiers ont été lus pour cette réponse, mais /);
    expect(answerText(FR, `Done\n\n${note}`)).toMatch(/^Done\n\nVos fichiers/);

    const cut = CHAT_INCOMPLETE_TEXT.length;
    const [kept] = withoutNotices([
      { role: "assistant", content: `Done\n\n${cut}\n\n${note}`, parts: ["Done", cut, note].map((text) => ({ type: "text", text })) },
    ]);
    expect(kept).toEqual({ role: "assistant", content: "Done", parts: [{ type: "text", text: "Done" }] });
  });
});

describe("a conversation opened again", () => {
  it("shows the name of a file that was not saved, without a link", () => {
    const message = { id: "u1", role: "user", parts: [{ ...file("", "photo.png"), mediaType: "image/png" }] } as UIMessage;
    const html = renderToStaticMarkup(createElement(RealMessageBubble, { message }));
    expect(html).toContain("photo.png");
    expect(html).not.toMatch(/<img|href=/);
  });

  it("tells the model that the file is no longer there", async () => {
    const { body, refusal } = await prepareAttachments(
      { messages: [{ role: "user", parts: [file("")] }, { role: "assistant", content: "Done" }, { role: "user", content: "And page 2?" }] },
      async () => [],
    );
    expect(refusal).toBeNull();
    expect(JSON.stringify(body.messages?.[0])).toContain("The content of a.pdf is not available to you");
  });
});
