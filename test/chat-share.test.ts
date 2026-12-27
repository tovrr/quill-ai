import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  sent: [] as Array<{ query: string; params: unknown[] }>,
  answer: (() => []) as (query: string, params: unknown[]) => unknown[][],
}));

// The real queries are built by drizzle; only the HTTP call to Neon is replaced.
vi.mock("@neondatabase/serverless", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@neondatabase/serverless")>()),
  neon: () => {
    const run = async (query: string, params: unknown[]) => {
      mocks.sent.push({ query, params });
      const rows = mocks.answer(query, params);
      return { rows, fields: [], rowCount: rows.length };
    };
    return Object.assign(run, { query: run, transaction: (queries: Promise<unknown>[]) => Promise.all(queries) });
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => (mocks.userId ? { user: { id: mocks.userId } } : null) } },
}));

import { DELETE, GET, POST } from "@/app/api/chats/[chatId]/share/route";
import { APPROVAL_TURN_CONTENT, APPROVAL_TURN_PARTS } from "@/lib/chat/approval-turn";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import { toSharedMessage, toSharedTitle } from "@/lib/chat/shared-message";
import { getSharedChat } from "@/lib/data/chat-shares";

const TOKEN = "t".repeat(43);
const context = { params: Promise.resolve({ chatId: "chat-1" }) };
const request = new Request("http://localhost/api/chats/chat-1/share");
const shareRequest = (body: unknown = { messageIds: ["m1", "m2"] }) =>
  new Request("http://localhost/api/chats/chat-1/share", { method: "POST", body: JSON.stringify(body) });
const writes = () => mocks.sent.filter(({ query }) => /^\s*(insert|update|delete)/i.test(query));

beforeEach(() => {
  mocks.userId = "owner";
  mocks.sent = [];
  mocks.answer = (query) => {
    if (/^\s*insert/i.test(query)) return [[TOKEN]];
    if (/from "chat_share"/.test(query)) return [[TOKEN]];
    if (/"chat"/.test(query) && !/"message"/.test(query)) return [["chat-1", "owner", "Title", null, null]];
    return [];
  };
});

describe("/api/chats/[chatId]/share: only the owner", () => {
  const methods = [
    ["GET", GET],
    ["POST", POST],
    ["DELETE", DELETE],
  ] as const;

  it.each(methods)("%s refuses a guest without asking the database", async (_, handler) => {
    mocks.userId = null;
    expect((await handler(request, context)).status).toBe(401);
    expect(mocks.sent).toHaveLength(0);
  });

  it.each(methods)("%s refuses another account and gives no link", async (_, handler) => {
    mocks.userId = "someone-else";
    const res = await handler(request, context);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(TOKEN);
    expect(mocks.sent).toHaveLength(1);
  });

  it("creates a link with a random token, not the id of the chat", async () => {
    const res = await POST(shareRequest(), context);
    expect(await res.json()).toEqual({ share: { path: `/share/${TOKEN}`, hasNewMessages: false } });
    expect(mocks.sent.some(({ query, params }) => query.includes("pg_advisory_xact_lock") && params[0] === "chat-dates:chat-1")).toBe(true);
    const [insert] = writes();
    expect(insert.query).toContain('ON CONFLICT ("chatId") DO UPDATE SET "sharedAt" = EXCLUDED."sharedAt"');
    expect(insert.params).toContain('["m1","m2"]');
    expect(insert.params).toContainEqual(expect.stringMatching(/^[A-Za-z0-9_-]{43}$/));
    await POST(shareRequest(), context);
    expect(writes()[1].params).not.toEqual(insert.params);
  });

  it("answers 409 when the saved messages are not the ones sent", async () => {
    const before = mocks.answer;
    mocks.answer = (query, params) => (/^\s*insert/i.test(query) ? [] : before(query, params));
    expect((await POST(shareRequest(), context)).status).toBe(409);
  });

  it.each([null, {}, { messageIds: "m1" }, { messageIds: [1] }])("refuses a request with no list of messages (%j)", async (body) => {
    expect((await POST(shareRequest(body), context)).status).toBe(400);
    expect(writes()).toHaveLength(0);
  });

  it("turns the link off for this chat only", async () => {
    const res = await DELETE(request, context);
    expect(await res.json()).toEqual({ share: null });
    expect(writes()).toEqual([{ query: 'delete from "chat_share" where "chat_share"."chatId" = $1', params: ["chat-1"] }]);
  });

  it("answers with a general text when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.answer = () => {
      throw new Error('relation "chat_share" does not exist');
    };
    const res = await GET(request, context);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("chat_share");
  });
});

describe("GET: messages added since the chat was shared", () => {
  const approval = [JSON.stringify(APPROVAL_TURN_PARTS), "user"];
  const text = [JSON.stringify([{ type: "text", text: "More" }]), "user"];

  it.each([
    ["none", [], false],
    ["a new message", [text], true],
    ["only answers to approval requests", [approval, approval], false],
    ["an approval answer and its reply", [approval, [null, "assistant"]], true],
  ])("%s", async (_, rows, hasNewMessages) => {
    const before = mocks.answer;
    mocks.answer = (query, params) => (/from "message"/.test(query) ? rows : before(query, params));
    const res = await GET(request, context);
    expect(await res.json()).toEqual({ share: { path: `/share/${TOKEN}`, hasNewMessages } });
    expect(mocks.sent.at(-1)?.query).toContain('"message"."createdAt" > "chat_share"."sharedAt"');
  });
});

describe("the public page of a shared chat", () => {
  it.each(["chat-1", "", `${TOKEN}x`, "3f0e8a52-0f5e-4a55-9d3e-1c2b3a4d5e6f"])(
    "does not look for an address that is not a token (%s)",
    async (token) => {
      expect(await getSharedChat(token)).toBeNull();
      expect(mocks.sent).toHaveLength(0);
    },
  );

  it("shows nothing for an unknown or turned-off link", async () => {
    mocks.answer = () => [];
    expect(await getSharedChat(TOKEN)).toBeNull();
    expect(mocks.sent).toHaveLength(1);
  });

  it("reads the messages through the link and only up to the moment it was made", async () => {
    mocks.answer = (query) =>
      /from "message"/.test(query)
        ? [
            ["user", "Hello", null],
            ["user", APPROVAL_TURN_CONTENT, JSON.stringify(APPROVAL_TURN_PARTS)],
            ["assistant", "Hi", null],
          ]
        : [["chat-1", "Title", null]];
    expect(await getSharedChat(TOKEN)).toEqual({
      title: "Title",
      createdAt: null,
      messages: [
        { role: "user", kind: "text", text: "Hello" },
        { role: "assistant", kind: "text", text: "Hi" },
      ],
    });
    const { query, params } = mocks.sent[1];
    expect(query).toContain('"message"."createdAt" <= "chat_share"."sharedAt"');
    expect(params).toEqual([TOKEN, "user", "assistant"]);
  });
});

describe("toSharedMessage", () => {
  it("leaves out images of the chat and of other sites", () => {
    expect(toSharedMessage("assistant", "![A cat](/api/files/img-1)\n![](https://example.com/x.png)")).toEqual({
      role: "assistant",
      kind: "text",
      text: "[Image not shared: A cat]\n[Image not shared]",
    });
  });

  it.each([
    ["![a](https://example.com/A_(b).png)", "[Image not shared: a]"],
    ['![a](https://example.com/a.png "t (x)") end', "[Image not shared: a] end"],
    ["![a [b]](https://example.com/a.png)", "[Image not shared: a [b]]"],
    ["![a](data:image/png;base64,AAAA)", "[Image not shared: a]"],
  ])("names an image: %s", (text, expected) => {
    for (const role of ["user", "assistant"] as const) {
      expect(toSharedMessage(role, text)).toEqual({ role, kind: "text", text: expected });
    }
  });

  it("names a created page without its code", () => {
    const page = { artifactVersion: 1, type: "page", title: "My page", payload: { html: "<!doctype html><html><body>secret</body></html>" } };
    const message = toSharedMessage("assistant", `<quill-artifact>${JSON.stringify(page)}</quill-artifact>`);
    expect(message).toEqual({ role: "assistant", kind: "artifact", type: "page", title: "My page" });
  });

  it.each([
    ['<quill-artifact>{"artifactVersion":1,"type":"react-app","payload":{"files":{"a.js":"let SECRET', "react-app"],
    ['Here it is: <quill-artifact>{"type":"page","payload":{"html":SECRET', "page"],
    ["<quill-artifact>not json SECRET</quill-artifact>", "document"],
    ['{"artifactVersion": 1, "type": "document", "payload": SECRET', "document"],
  ])("names a creation that cannot be read (%s)", (content, type) => {
    expect(toSharedMessage("assistant", content)).toEqual({ role: "assistant", kind: "artifact", type, title: null });
  });

  it.each([
    'The answer starts with <quill-artifact> and has "artifactVersion": 1 inside.',
    "Use the `<quill-artifact>` tag.",
    "The format is:\n```\n<quill-artifact>\n...\n</quill-artifact>\n```",
    'In package.json, set {"main": "index.js", "type": "module"}.',
    'Call it with { "title": "My page", "size": 3 }.',
    'Add this to package.json:\n```json\n{\n  "exports": {\n    "./styles.css": "./dist/styles.css"\n  }\n}\n```\nThen publish.',
    'Set "exports": {"./styles.css": "./dist/styles.css"} in package.json.',
    '```json\n{\n  "name": "kit",\n  "main": "./dist/index.js",\n  "files": ["dist"],\n  "exports": { ".": "./dist/index.js", "./styles.css": "./dist/styles.css" }\n}\n```',
    'The map looks like this:\n```json\n{"src/a.ts": "one"}\n```\nEach key is a path.',
    'The Gist API expects {"files": {"a.txt": {"content": "Hello"}}} in the body.',
    'The Gist API expects:\n```json\n{"files": {"docs/a.md": {"content": "Hello"}}}\n```',
    '{"files": {"a.md": {"content": "Hello"}}}',
    '```jsonc\n{\n  "src/a.css": "one" // the theme\n}\n```',
    'Add `"./styles.css": "./dist/styles.css"` to exports.',
    'Add this line:\n```json\n"./styles.css": "./dist/styles.css"\n```\nThen publish.',
    'Put "./styles.css": "./dist/styles.css" in exports.',
    'Set {"./styles.css": "./dist/styles.css" /* the theme */} and publish.',
    'Set ("./styles.css": "./dist/styles.css"). Then publish.',
    'Map {"lib/x.js": "https://cdn.example.com/x.js?v=1"} in the import map.',
    'Use {"files": {"notes.txt": ...}} or {"files": {"notes.txt": <text>}} in the body.',
    'Use {"files": {"notes.txt": "Hello"}} in the body.',
    'Use {"files": {"styles.css": "dist/styles.css"}} in the config.',
    'Send this:\n```json\n{"files": {"docs/a.md": "Hello"}}\n```\nThe key is a path.',
  ])("keeps an answer that only mentions the format (%s)", (text) => {
    expect(toSharedMessage("assistant", text)).toEqual({ role: "assistant", kind: "text", text });
  });

  const page = { artifactVersion: 1, type: "page", title: 'A "b"', payload: { html: "<!doctype html><html><body>x</body></html>" } };
  const doc = { artifactVersion: 1, type: "document", title: "Notes", payload: { markdown: "# x" } };
  const files = { "src/App.tsx": "a", "src/main.tsx": "b" };

  it.each([
    ["tag", `<quill-artifact>${JSON.stringify(page)}</quill-artifact>`],
    ["tag and text", `Here it is:\n<quill-artifact>\n${JSON.stringify(doc, null, 2)}\n</quill-artifact>\n\nEnjoy.`],
    ["tag and fence", `<quill-artifact>\n\`\`\`json\n${JSON.stringify(page)}`],
    ["fence", `Done.\n\`\`\`json\n${JSON.stringify(doc)}\n\`\`\`\nBye`],
    ["JSON alone", JSON.stringify(doc)],
    ["envelope", JSON.stringify({ artifactVersion: 1, artifact: { type: "react-app", title: "App", payload: { files } } })],
    ["project declared as a page", JSON.stringify({ artifactVersion: 1, artifact: { type: "page", title: "App", payload: { files } } })],
    ["Next.js project declared as a page", `<quill-artifact>${JSON.stringify({ artifactVersion: 1, type: "page", payload: { files: { "app/layout.tsx": "a", "app/page.tsx": "b" } } })}</quill-artifact>`],
    ["project of an unknown type", `<quill-artifact>${JSON.stringify({ artifactVersion: 1, type: "website", payload: { files } })}</quill-artifact>`],
    ["project declared as a page, badly escaped", `<quill-artifact>${JSON.stringify({ artifactVersion: 1, type: "page", payload: { files: { "app/layout.tsx": "a", "app/page.tsx": "it's" } } }).replace("it's", "it\\'s")}</quill-artifact>`],
    ["version last", JSON.stringify({ type: "page", title: "Last", payload: page.payload, artifactVersion: 1 })],
    ["files", JSON.stringify({ files, title: "Shop" })],
    ["file map", JSON.stringify(files)],
    ["Next.js file map", JSON.stringify({ "app/layout.tsx": "a", "app/page.tsx": "b" })],
    ["fenced files after text", `Here:\n\`\`\`json\n${JSON.stringify({ files })}\n\`\`\``],
    ["files after text", `Here: ${JSON.stringify({ files: { "App.tsx": "a\nb" } })}`],
    ["files badly quoted, then text", 'Here: {"files": {"App.tsx": "import x from "react";"}} Bye.'],
    ["file that starts with a quote", 'Here: {"src/App.tsx": ""use client"; const x = 1;"} Bye.'],
    ["one line of code, then text", 'Here: {"src/App.tsx": "export default () => null"} Bye.'],
    ["files of one line, then text", 'Here: {"files": {"App.tsx": "export default () => null", "index.css": "body { margin: 0 }"}} Bye.'],
    ["files of another kind, then text", 'Here: {"files": {".env.example": "PORT=1\\nHOST=a", "Dockerfile": "FROM node"}} Bye.'],
    ["a call, then text", 'Here: {"files": {"main.py": "print(1)"}} Bye.'],
    ["an export, then text", 'Here: {"src/index.ts": "export * from \'./app\'"} Bye.'],
    ["an escape missing", 'Here: {"src/App.tsx": "\\"use client";\\nimport x"} Bye.'],
    ["a file next to a path, then text", 'Here: {"main.ts": "run();", "src/a.ts": "one"} Bye.'],
    ["a file name without its quote", 'Here: {"files": {"App.tsx: "import x"}} Bye.'],
    ["a file without its colon", 'Here: {"files": {"App.tsx" "import x"}} Bye.'],
    ["a file without its opening quote", 'Here: {"files": {"App.tsx": import x"}} Bye.'],
    ["markup badly quoted", 'Here: {"src/App.tsx": "<div className=" box">"} Bye.'],
    ["file map after text", `Here you go:\n${JSON.stringify(files)}`],
    ["page without version after text", `Here:\n${JSON.stringify({ type: "page", title: "P", payload: page.payload })}`],
    ["version on the line of the text", `Here: ${JSON.stringify(doc)}`],
    ["inside an array", JSON.stringify([doc])],
    ["far from the margin", `Here:\n${" ".repeat(40)}${JSON.stringify(doc)}`],
    ["tag, words, then JSON", `See <quill-artifact> this is the page: ${JSON.stringify(page)}`],
    ["tag and page without JSON", `Here: <quill-artifact>${page.payload.html}</quill-artifact>`],
    ["one file of code, then text", 'Here:\n```json\n{"src/App.tsx": "import x;\\nexport default x;"}\n```\nBye.'],
    ["file cut off", 'Here:\n{"src/App.tsx": "import x'],
    ["file badly quoted, then text", 'Here: {"src/App.tsx": "import x from "react";"} Bye.'],
    ["page cut off", `<quill-artifact>${JSON.stringify(page).slice(0, -3)}`],
  ])("names a creation as the chat does: %s", (_, content) => {
    const shown = parseBuilderArtifact(content);
    const shared = readSharedCreation(content);
    if (shown) expect(shared?.type).toBe(shown.type);
    // The chat gives a file map a title made from its type.
    if (shared?.title) expect(shared.title).toBe(shown?.title ?? shared.title);
    expect(shared).not.toBeNull();
  });

  it("names everything the chat recognises, wherever it is in the answer", () => {
    const creations = [
      page,
      doc,
      { type: "page", payload: page.payload },
      { files },
      { files: { "App.tsx": "a" }, title: "Z" },
      files,
      { artifactVersion: 1, artifact: { type: "react-app", payload: { files } } },
    ];
    const before = ["", "Here: ", "Here:\n", "<quill-artifact>", "Here: <quill-artifact>\n", "```json\n", "Here:\n```json\n", "["];
    const after = ["", "\n```", "</quill-artifact>", "\nBye.", "]", '\n```\nThen {"a": 1}'];
    const missed: string[] = [];
    let recognised = 0;
    for (const creation of creations) {
      const json = JSON.stringify(creation);
      for (const body of [json, JSON.stringify(creation, null, 2), json.slice(0, -1), json.slice(0, -4), json.replace(",", "")]) {
        for (const start of before) {
          for (const end of after) {
            const content = start + body + end;
            if (!parseBuilderArtifact(content)) continue;
            recognised += 1;
            if (!readSharedCreation(content)) missed.push(content);
          }
        }
      }
    }
    expect(recognised).toBeGreaterThan(500);
    expect(missed).toEqual([]);
  });

  it.each(["!", "![", "![a](", "![a]((x)", "![[a]", "[", "[a](", "`", "{", '{"', "<quill-artifact>", '"title":"', '"a.js":"', "data:a/a;", " ", "\n"])(
    "handles a very long message (%j)",
    (unit) => {
      const text = `${unit.repeat(100_000 / unit.length)}x`;
      const start = performance.now();
      toSharedMessage("assistant", text);
      toSharedMessage("user", text);
      expect(performance.now() - start).toBeLessThan(1000);
    },
  );

  it("keeps a normal title and hides one made of JSON", () => {
    expect(toSharedTitle("Trip to Lisbon")).toBe("Trip to Lisbon");
    expect(toSharedTitle('{"role":"user","parts":[{"type":"file","filename":"cv...')).toBe("Shared conversation");
  });

  const file = { type: "file", mediaType: "application/pdf", filename: "cv.pdf", url: "data:application/pdf;base64,AAAA" };
  const typed = { type: "text", text: "Read this" };

  it.each([
    ["text and a file", "Read this", [typed, file], "Read this"],
    ["a file only", JSON.stringify({ role: "user", parts: [file] }), [file], "[File not shared]"],
    ["a file only, stored parts missing", JSON.stringify({ role: "user", parts: [file] }), null, "[File not shared]"],
    [
      "blocks of content",
      "",
      [{ type: "text", text: JSON.stringify({ role: "user", content: [{ type: "image", image: "https://example.com/a.png" }] }) }],
      "[File not shared]",
    ],
    ["text in the content only", "Read this", [file], "Read this"],
    ["no text at all", "[non-text content]", [file], "[File not shared]"],
    ["a file in another form", '{"role":"user","image":"https://example.com/a.png"}', [file], "[File not shared]"],
    ["JSON typed by the user", '{"content":["a"]}', [{ type: "text", text: '{"content":["a"]}' }], '{"content":["a"]}'],
    ["an address of a file in the text", "See data:image/png;base64,AAAA== here", null, "See [File not shared] here"],
  ])("keeps the text a user typed: %s", (_, content, parts, text) => {
    const expected = { role: "user", kind: "text", text };
    expect(toSharedMessage("user", content, parts)).toEqual(expected);
    expect(toSharedMessage("user", content, parts && JSON.stringify(parts))).toEqual(expected);
  });
});
