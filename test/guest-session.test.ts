import { afterEach, describe, expect, it, vi } from "vitest";
import { GUEST_CHAT_TITLE_PREFIX, GUEST_SESSION_KEY, leaveGuestChat } from "@/lib/chat/guest-session";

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

afterEach(() => vi.unstubAllGlobals());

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
