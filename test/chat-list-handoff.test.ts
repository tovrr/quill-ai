import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const endSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: endSession } }));
vi.mock("@/lib/push/device", () => ({ forgetDeviceAlerts: async () => {} }));

const KEY = "quill_chat_list_handoff_v1";
const FIRST = [{ id: "a", title: "First" }];
const LIST = { userId: "u1", chats: FIRST };
const store = new Map<string, string>();

/** A page load: the module starts anew, the tab's storage stays. */
const loadPage = () => {
  vi.resetModules();
  return import("@/lib/chat/chat-list-handoff");
};

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the chat list handed to the next page", () => {
  it("can be read by both sidebars, then is gone once the session is known", async () => {
    (await loadPage()).handOffChatList("u1", FIRST);
    const next = await loadPage();
    expect(next.readHandedOffChatList()).toEqual(LIST);
    expect(next.readHandedOffChatList()).toEqual(LIST);
    next.clearReceivedChatList();
    expect(next.readHandedOffChatList()).toBeNull();
    expect(store.size).toBe(0);
  });

  it("survives a session read that ends after a second click", async () => {
    (await loadPage()).handOffChatList("u1", FIRST);
    const second = await loadPage();
    second.handOffChatList("u1", FIRST);
    second.clearReceivedChatList();
    expect((await loadPage()).readHandedOffChatList()).toEqual(LIST);
  });

  it("is removed, not shown, past its short life", async () => {
    (await loadPage()).handOffChatList("u1", FIRST);
    vi.advanceTimersByTime(9_999);
    expect((await loadPage()).readHandedOffChatList()).toEqual(LIST);
    vi.advanceTimersByTime(2);
    expect((await loadPage()).readHandedOffChatList()).toBeNull();
    expect(store.size).toBe(0);
  });

  it("stays on screen for its own account only", async () => {
    (await loadPage()).handOffChatList("u1", FIRST);
    const { readHandedOffChatList, chatsOfAccount } = await loadPage();
    const received = readHandedOffChatList()!;
    expect(chatsOfAccount(received.chats, received.userId, "u1")).toEqual(FIRST);
    expect(chatsOfAccount(received.chats, received.userId, "u2")).toEqual([]);
    expect(chatsOfAccount(received.chats, null, "u1")).toEqual([]);
  });

  it("keeps only the id and the title of a chat", async () => {
    (await loadPage()).handOffChatList("u1", [{ ...FIRST[0], visibility: "private" } as { id: string; title: string }]);
    expect(store.get(KEY)).not.toContain("visibility");
  });

  it("is not handed over without its account", async () => {
    (await loadPage()).handOffChatList(null, FIRST);
    expect(store.size).toBe(0);
  });

  it.each(["not json", "null", "[]", "{}", '{"chats":[{"id":"a","title":"x"}]}'])("ignores a broken value: %s", async (value) => {
    store.set(KEY, value);
    expect((await loadPage()).readHandedOffChatList()).toBeNull();
  });

  it("ignores a list without its account", async () => {
    store.set(KEY, JSON.stringify({ at: Date.now(), chats: FIRST }));
    expect((await loadPage()).readHandedOffChatList()).toBeNull();
  });

  it("ignores a broken chat", async () => {
    store.set(KEY, JSON.stringify({ at: Date.now(), userId: "u1", chats: [null, 1, { id: 2, title: "x" }, ...FIRST] }));
    expect((await loadPage()).readHandedOffChatList()).toEqual(LIST);
  });

  it("does not throw when the browser keeps nothing", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    const page = await loadPage();
    expect(() => page.handOffChatList("u1", FIRST)).not.toThrow();
    expect(page.readHandedOffChatList()).toBeNull();
    expect(page.clearReceivedChatList).not.toThrow();
  });

  it("leaves no title of the account behind after a sign-out, even once handed over", async () => {
    endSession.mockResolvedValue({ error: null });
    (await loadPage()).handOffChatList("u1", FIRST);
    const { signOut } = await import("@/lib/auth/sign-out");
    expect(await signOut()).toBe(true);
    expect(store.size).toBe(0);
  });
});
