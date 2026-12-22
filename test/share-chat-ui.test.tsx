import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSharedChat: vi.fn() }));

// The real window is drawn in a portal, which static rendering leaves out.
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { Dialog: Pass, DialogContent: Pass, DialogDescription: Pass, DialogHeader: Pass, DialogTitle: Pass };
});
vi.mock("@/lib/data/chat-shares", () => ({ getSharedChat: mocks.getSharedChat }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import SharePage, { dynamic, metadata } from "@/app/share/[token]/page";
import { ShareChatPanel, requestShare } from "@/components/agent/ShareChat";

const share = { path: "/share/abc", hasNewMessages: false };
const panelProps = {
  share: share as typeof share | null | undefined,
  url: "https://nirlo.app/share/abc",
  busy: false,
  copied: false,
  error: null as string | null,
  onShare: vi.fn(),
  onStop: vi.fn(),
  onCopy: vi.fn(),
};

type ButtonProps = { children?: ReactNode; onClick?: () => void; disabled?: boolean };

/** The buttons of the window, by their text. */
function buttons(overrides: Partial<typeof panelProps>): Record<string, ButtonProps> {
  const found: Record<string, ButtonProps> = {};
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) return;
      const { props } = child as ReactElement<ButtonProps>;
      if (props.onClick && typeof props.children === "string") found[props.children] = props;
      else visit(props.children);
    });
  visit(ShareChatPanel({ ...panelProps, ...overrides }));
  return found;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("share window", () => {
  it("waits for the state of the link before it offers to create one", () => {
    expect(buttons({ share: undefined })["Create link"].disabled).toBe(true);
  });

  it("creates a link for a private chat", () => {
    const shown = buttons({ share: null });
    expect(Object.keys(shown)).toEqual(["Create link"]);
    shown["Create link"].onClick?.();
    expect(panelProps.onShare).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(<ShareChatPanel {...panelProps} share={null} />)).not.toContain("/share/abc");
  });

  it("copies the link and turns it off", () => {
    const shown = buttons({});
    expect(Object.keys(shown)).toEqual(["Stop sharing", "Copy link"]);
    shown["Copy link"].onClick?.();
    expect(panelProps.onCopy).toHaveBeenCalledOnce();
    shown["Stop sharing"].onClick?.();
    expect(panelProps.onStop).toHaveBeenCalledOnce();
    expect(panelProps.onShare).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(<ShareChatPanel {...panelProps} />)).toContain('value="https://nirlo.app/share/abc"');
  });

  it("offers to add messages only when there are new ones", () => {
    const shown = buttons({ share: { ...share, hasNewMessages: true } });
    expect(Object.keys(shown)).toEqual(["Stop sharing", "Add new messages", "Copy link"]);
    shown["Add new messages"].onClick?.();
    expect(panelProps.onShare).toHaveBeenCalledOnce();
  });

  it("blocks its buttons during a request and shows an error", () => {
    expect(Object.values(buttons({ busy: true })).every((button) => button.disabled)).toBe(true);
    expect(Object.keys(buttons({ copied: true }))).toContain("Copied!");
    const html = renderToStaticMarkup(<ShareChatPanel {...panelProps} error="Something went wrong. Please try again." />);
    expect(html).toMatch(/role="alert"[^>]*>Something went wrong/);
  });
});

describe("requestShare", () => {
  it.each(["GET", "POST", "DELETE"] as const)("%s returns the state of the link", async (method) => {
    const fetchMock = vi.fn(async () => Response.json({ share }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestShare("a/b", method)).toEqual(share);
    expect(fetchMock).toHaveBeenCalledWith("/api/chats/a%2Fb/share", { method, cache: "no-store" });
  });

  it("fails when the server refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "no" }, { status: 500 })));
    await expect(requestShare("c1", "POST")).rejects.toThrow("500");
  });
});

describe("/share/[token]", () => {
  const open = () => SharePage({ params: Promise.resolve({ token: "abc" }) });
  const render = async (messages: unknown[]) => {
    mocks.getSharedChat.mockResolvedValue({ title: "Trip", createdAt: null, messages });
    return renderToStaticMarkup(await open());
  };

  it("shows the title, the messages and what was created", async () => {
    const html = await render([
      { role: "user", kind: "text", text: "Plan **it**" },
      { role: "assistant", kind: "text", text: "- **Saturday**: Alfama" },
      { role: "assistant", kind: "artifact", type: "page", title: "Lisbon" },
      { role: "assistant", kind: "artifact", type: "react-app", title: null },
    ]);
    expect(html).toContain("Trip");
    expect(html).toContain("4 messages");
    expect(html).toContain("Plan **it**");
    expect(html).toContain(">Saturday</strong>");
    expect(html).toMatch(/Lisbon<\/span>.*Page<\/span>/);
    expect(html.match(/React app/g)).toHaveLength(1);
  });

  it("names an image instead of loading it", async () => {
    const html = await render([
      { role: "assistant", kind: "text", text: "# A\n![Tram](https://example.com/x.png)" },
      { role: "user", kind: "text", text: "![Tram](https://example.com/x.png)" },
    ]);
    expect(html).toContain("[Image not shared: Tram]");
    expect(html).not.toContain("<img");
  });

  it("answers not found for an unknown link and when the database fails", async () => {
    mocks.getSharedChat.mockResolvedValue(null);
    await expect(open()).rejects.toThrow("NOT_FOUND");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getSharedChat.mockRejectedValue(new Error("down"));
    await expect(open()).rejects.toThrow("NOT_FOUND");
  });

  it("is read on every visit and stays out of search engines", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata).toMatchObject({ robots: { index: false, follow: false }, referrer: "no-referrer" });
  });
});
