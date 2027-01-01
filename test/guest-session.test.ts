import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GUEST_CHAT_TITLE_PREFIX,
  GUEST_SESSION_KEY,
  hasGuestConversation,
  leaveGuestChat,
  openNewChat,
  readStoredGuestSession,
  startGuestConversation,
  type SessionRead,
} from "@/lib/chat/guest-session";
import { THEMES, defaultThemeValues } from "@/lib/themes/catalog";
import { openTheme, openThemeAsGuest } from "@/lib/themes/open";
import { themeConversation } from "@/lib/themes/render";

function browser(stored: Record<string, string>) {
  const items = new Map(Object.entries(stored));
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  return { items, page };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("leaveGuestChat", () => {
  const session = JSON.stringify({ chatId: "c1", messages: [] });

  it("removes the conversation and its title as the page closes, even when saved again in between", () => {
    const { items, page } = browser({ [GUEST_SESSION_KEY]: session, [`${GUEST_CHAT_TITLE_PREFIX}c1`]: "Mine", other: "kept" });
    const open = vi.fn();
    leaveGuestChat(open);
    expect(open).toHaveBeenCalledOnce();
    expect(items.has(GUEST_SESSION_KEY)).toBe(true);
    localStorage.setItem(GUEST_SESSION_KEY, session);
    page.dispatchEvent(new Event("pagehide"));
    expect([...items.keys()]).toEqual(["other"]);
  });

  it("keeps the conversation when the page closes without that click", () => {
    const { items, page } = browser({ [GUEST_SESSION_KEY]: session });
    page.dispatchEvent(new Event("pagehide"));
    expect(items.get(GUEST_SESSION_KEY)).toBe(session);
  });

  it("does nothing without a conversation", () => {
    const { items, page } = browser({});
    leaveGuestChat(() => {});
    page.dispatchEvent(new Event("pagehide"));
    expect(items.size).toBe(0);
  });
});

describe("openNewChat", () => {
  const session = JSON.stringify({ chatId: "c1", messages: [] });
  const guest: SessionRead = { data: null, error: null };

  it.each<[string, () => Promise<SessionRead> | null, boolean]>([
    ["a visitor without an account", () => Promise.resolve(guest), false],
    ["an account", () => Promise.resolve({ data: { user: { id: "u1" } }, error: null }), true],
    ["an error of the server", () => Promise.resolve({ data: null, error: { status: 500 } }), true],
    ["a failed read", () => Promise.reject(new Error("offline")), true],
    ["no read", () => null, true],
  ])("opens the chat for %s", async (_case, read, kept) => {
    const { items, page } = browser({ [GUEST_SESSION_KEY]: session });
    const open = vi.fn();
    await openNewChat(read(), open);
    page.dispatchEvent(new Event("pagehide"));
    expect(open).toHaveBeenCalledOnce();
    expect(items.has(GUEST_SESSION_KEY)).toBe(kept);
  });

  it("waits for a session still loading", async () => {
    const { items, page } = browser({ [GUEST_SESSION_KEY]: session });
    const open = vi.fn();
    let answer = (_read: SessionRead) => {};
    const done = openNewChat(new Promise((resolve) => (answer = resolve)), open);
    await Promise.resolve();
    expect(open).not.toHaveBeenCalled();
    answer(guest);
    await done;
    page.dispatchEvent(new Event("pagehide"));
    expect(open).toHaveBeenCalledOnce();
    expect(items.has(GUEST_SESSION_KEY)).toBe(false);
  });

  it("opens without removing anything when the session never answers", async () => {
    vi.useFakeTimers();
    const { items, page } = browser({ [GUEST_SESSION_KEY]: session });
    const open = vi.fn();
    const done = openNewChat(new Promise(() => {}), open);
    await vi.advanceTimersByTimeAsync(2_000);
    await done;
    page.dispatchEvent(new Event("pagehide"));
    expect(open).toHaveBeenCalledOnce();
    expect(items.has(GUEST_SESSION_KEY)).toBe(true);
  });
});

describe("startGuestConversation", () => {
  it("keeps a conversation that /agent can read, in place of the old one and its title", () => {
    const old = JSON.stringify({ chatId: "c1", messages: [{}], updatedAt: Date.now() });
    const { items } = browser({ [GUEST_SESSION_KEY]: old, [`${GUEST_CHAT_TITLE_PREFIX}c1`]: "Mine", other: "kept" });
    startGuestConversation("Request", "Answer");
    expect([...items.keys()].sort()).toEqual(["other", GUEST_SESSION_KEY].sort());
    const session = readStoredGuestSession();
    expect(session?.chatId).toMatch(/^[0-9a-f-]{36}$/);
    expect(session?.messages).toMatchObject([
      { role: "user", parts: [{ type: "text", text: "Request" }] },
      { role: "assistant", parts: [{ type: "text", text: "Answer" }] },
    ]);
    expect(hasGuestConversation()).toBe(true);
  });

  it.each([
    ["nothing", {}, false],
    ["text that is not JSON", { [GUEST_SESSION_KEY]: "{" }, false],
    ["no message", { [GUEST_SESSION_KEY]: JSON.stringify({ chatId: "c1", messages: [], updatedAt: Date.now() }) }, false],
    ["a conversation older than a day", { [GUEST_SESSION_KEY]: JSON.stringify({ chatId: "c1", messages: [{}], updatedAt: Date.now() - 86_400_001 }) }, false],
    ["a conversation of today", { [GUEST_SESSION_KEY]: JSON.stringify({ chatId: "c1", messages: [{}], updatedAt: Date.now() }) }, true],
  ])("knows whether there is a conversation to replace: %s", (_case, stored: Record<string, string>, expected) => {
    browser(stored);
    expect(hasGuestConversation()).toBe(expected);
  });
});

describe("opening a theme", () => {
  const theme = THEMES[0];
  const values = { ...defaultThemeValues(theme), name: "Chez Léa" };
  const old = JSON.stringify({ chatId: "c1", messages: [{}], updatedAt: Date.now() });
  const answer = (status: number, body: object = {}, headers = {}) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status, headers })));

  it("puts the site in the browser of a visitor", async () => {
    browser({});
    answer(401);
    expect(await openTheme(theme, values, "fr")).toEqual({ address: "/agent" });
    expect(readStoredGuestSession()?.messages[1]).toMatchObject({ parts: [{ text: themeConversation(theme, values, "fr").answer }] });
  });

  it("asks before it replaces the conversation of a visitor", async () => {
    const { items } = browser({ [GUEST_SESSION_KEY]: old });
    answer(401);
    expect(await openTheme(theme, values, "fr")).toBe("replace");
    expect(items.get(GUEST_SESSION_KEY)).toBe(old);
    expect(openThemeAsGuest(theme, values, "fr")).toEqual({ address: "/agent" });
    expect(readStoredGuestSession()?.chatId).not.toBe("c1");
  });

  it("fails when the browser keeps nothing", () => {
    browser({});
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} });
    expect(openThemeAsGuest(theme, values, "fr")).toBe("failed");
  });

  it.each([
    [200, { chatId: "a b" }, { address: "/agent?chat=a%20b" }],
    [200, {}, "failed"],
    [429, {}, "limit"],
    [429, {}, "limit", { "Retry-After": "86400" }],
    [429, {}, "busy", { "Retry-After": "30" }],
    [500, {}, "failed"],
  ])("with an account, leaves the browser as it is: %s %o", async (status, body, expected, headers = {}) => {
    const { items } = browser({ [GUEST_SESSION_KEY]: old });
    answer(status, body, headers);
    expect(await openTheme(theme, values, "fr")).toEqual(expected);
    expect(items.get(GUEST_SESSION_KEY)).toBe(old);
  });
});
