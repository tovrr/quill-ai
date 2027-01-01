import { afterEach, describe, expect, it, vi } from "vitest";
import { GUEST_CHAT_TITLE_PREFIX, GUEST_SESSION_KEY, leaveGuestChat, openNewChat, type SessionRead } from "@/lib/chat/guest-session";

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
