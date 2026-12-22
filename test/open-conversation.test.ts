import { describe, expect, it } from "vitest";
import { conversationLoadErrorText, isConversationOpen, needsFullLoad } from "@/lib/chat/open-conversation";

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
