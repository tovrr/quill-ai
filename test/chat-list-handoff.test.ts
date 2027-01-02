import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHandedOffChatList, handOffChatList, readHandedOffChatList } from "@/lib/chat/chat-list-handoff";
import { signOut } from "@/lib/auth/sign-out";

const endSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: endSession } }));
vi.mock("@/lib/push/device", () => ({ forgetDeviceAlerts: async () => {} }));

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the chat list handed to the next page", () => {
  it("can be read by both sidebars, then is gone once cleared", () => {
    handOffChatList([{ id: "a", title: "First" }]);
    expect(readHandedOffChatList()).toEqual([{ id: "a", title: "First" }]);
    expect(readHandedOffChatList()).toHaveLength(1);
    clearHandedOffChatList();
    expect(readHandedOffChatList()).toEqual([]);
    expect(store.size).toBe(0);
  });

  it("keeps only the id and the title", () => {
    handOffChatList([{ id: "a", title: "First", userId: "u1" } as { id: string; title: string }]);
    expect([...store.values()].join()).not.toContain("u1");
  });

  it.each(["not json", "null", "{}", '[null, 1, {"id": 2, "title": "x"}]'])("ignores a broken value: %s", (value) => {
    handOffChatList([]);
    store.set([...store.keys()][0], value);
    expect(readHandedOffChatList()).toEqual([]);
  });

  it("does not throw when the browser keeps nothing", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => handOffChatList([{ id: "a", title: "First" }])).not.toThrow();
    expect(readHandedOffChatList()).toEqual([]);
    expect(clearHandedOffChatList).not.toThrow();
  });

  it("leaves no title of the account behind after a sign-out", async () => {
    endSession.mockResolvedValue({ error: null });
    handOffChatList([{ id: "a", title: "First" }]);
    expect(await signOut()).toBe(true);
    expect(store.size).toBe(0);
  });
});
