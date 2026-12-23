import { afterEach, describe, expect, it, vi } from "vitest";
import {
  conversationLoadErrorText,
  fetchSavedConversation,
  hasPendingApproval,
  isConversationOpen,
  needsFullLoad,
  showSavedConversation,
  waitsForApproval,
  withUnsavedAnswer,
} from "@/lib/chat/open-conversation";
import { clearShareRequest, isShareRequested, onShareWindow, openShareWindow } from "@/lib/chat/share-window";

describe("isConversationOpen", () => {
  it.each([
    ["/agent", "?chat=chat-1", true],
    ["/agent", "?killer=x&chat=chat-1", true],
    ["/agent", "?chat=chat-2", false],
    ["/agent", "", false],
    ["/missions", "?chat=chat-1", false],
  ])("%s%s: %s", (pathname, search, open) => {
    expect(isConversationOpen({ pathname, search }, "chat-1")).toBe(open);
  });
});

describe("conversationLoadErrorText", () => {
  it("does not suggest a refresh for a conversation that is gone", () => {
    expect(conversationLoadErrorText(404)).toBe("This conversation was not found. It may have been deleted.");
    expect(conversationLoadErrorText(500)).toBe("Failed to load this conversation. Refresh and try again.");
  });
});

describe("the Chat link of the navigation", () => {
  it("loads the page anew only when a conversation or an agent is open in it", () => {
    expect(needsFullLoad({ pathname: "/agent", search: "?chat=a" }, "/agent")).toBe(true);
    expect(needsFullLoad({ pathname: "/agent", search: "?killer=b" }, "/agent")).toBe(true);
    expect(needsFullLoad({ pathname: "/agent", search: "" }, "/agent")).toBe(false);
    expect(needsFullLoad({ pathname: "/approvals", search: "?chat=a" }, "/agent")).toBe(false);
    expect(needsFullLoad({ pathname: "/agent", search: "?chat=a" }, "/approvals")).toBe(false);
  });
});

describe("the saved conversation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is read from the server, and must have messages", async () => {
    let answer = Response.json({ messages: [{ id: "m1" }] });
    vi.stubGlobal("fetch", async () => answer);
    expect(await fetchSavedConversation("chat-1")).toEqual({ title: null, messages: [{ id: "m1" }] });
    answer = Response.json({ chat: { title: " Boats " }, messages: [{ id: "m1" }] });
    expect(await fetchSavedConversation("chat-1")).toEqual({ title: "Boats", messages: [{ id: "m1" }] });
    answer = Response.json({ messages: [] });
    await expect(fetchSavedConversation("chat-1")).rejects.toThrow();
    answer = Response.json({ messages: [{ id: "m1" }] }, { status: 500 });
    await expect(fetchSavedConversation("chat-1")).rejects.toThrow();
  });

  function errorOnScreen() {
    const screen = { error: "Failed to load" as string | null, title: "New chat", messages: [] as { id: string }[] };
    const show = () =>
      showSavedConversation("chat-1", {
        clearError: () => (screen.error = null),
        setTitle: (title) => (screen.title = title),
        setMessages: (saved) => (screen.messages = saved),
      });
    return { screen, show };
  }

  it("replaces the error of a failed load, with its title and messages", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ chat: { title: "Boats" }, messages: [{ id: "m1" }, { id: "m2" }] }));
    const { screen, show } = errorOnScreen();
    expect(await show()).toEqual(["m1", "m2"]);
    expect(screen).toEqual({ error: null, title: "Boats", messages: [{ id: "m1" }, { id: "m2" }] });
  });

  it("keeps the title on screen when none is saved", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ messages: [{ id: "m1" }] }));
    const { screen, show } = errorOnScreen();
    await show();
    expect(screen).toMatchObject({ error: null, title: "New chat" });
  });

  it("leaves the error and the screen alone when it fails again", async () => {
    vi.stubGlobal("fetch", async () => Response.json({}, { status: 500 }));
    const { screen, show } = errorOnScreen();
    await expect(show()).rejects.toThrow();
    expect(screen).toEqual({ error: "Failed to load", title: "New chat", messages: [] });
  });

  it("keeps an answer that is not saved yet, and replaces one that is", () => {
    const question = { id: "q", role: "user" };
    const partial = { id: "partial", role: "assistant" };
    const whole = { id: "a", role: "assistant" };
    expect(withUnsavedAnswer([question], [question, partial])).toEqual([question, partial]);
    expect(withUnsavedAnswer([question, whole], [question, partial])).toEqual([question, whole]);
    expect(withUnsavedAnswer([question], [question])).toEqual([question]);
  });

  it("knows an answer that waits for an approval", () => {
    expect(waitsForApproval({ parts: [{ type: "text" }, { type: "tool-x", state: "approval-requested" }] })).toBe(true);
    expect(waitsForApproval({ parts: [{ type: "tool-x", state: "approval-responded" }] })).toBe(false);
  });

  it("forgets an approval request once a new question follows it", () => {
    const question = { parts: [{ type: "text" }] };
    const request = { parts: [{ type: "tool-x", state: "approval-requested" }] };
    expect(hasPendingApproval([question, request])).toBe(true);
    expect(hasPendingApproval([question, request, question])).toBe(false);
    expect(hasPendingApproval([question, request, question, question])).toBe(false);
    expect(hasPendingApproval([])).toBe(false);
  });
});

describe("the share window, asked for from the sidebar", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubWindow(search: string) {
    const assign = vi.fn();
    const target = new EventTarget();
    vi.stubGlobal(
      "window",
      Object.assign(target, { location: { origin: "https://nirlo.app", pathname: "/agent", search, assign } }),
    );
    return assign;
  }

  it("opens on the conversation on screen", () => {
    const assign = stubWindow("?chat=chat-1");
    const open = vi.fn();
    const other = vi.fn();
    const stop = onShareWindow("chat-1", open);
    onShareWindow("chat-2", other);
    openShareWindow("chat-1");
    stop();
    openShareWindow("chat-1");
    expect(open).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("loads any other conversation first", () => {
    const assign = stubWindow("?chat=chat-2");
    openShareWindow("chat-1");
    const url = new URL(assign.mock.calls[0][0]);
    expect(url.searchParams.get("chat")).toBe("chat-1");
    expect(isShareRequested(url.search)).toBe(true);
    expect(clearShareRequest(url)).toBe(true);
    expect(isShareRequested(url.search)).toBe(false);
    expect(clearShareRequest(url)).toBe(false);
  });
});
