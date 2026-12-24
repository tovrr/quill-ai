import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSharedChat: vi.fn(), copyText: vi.fn(), locale: undefined as string | undefined }));

// The real window is drawn in a portal, which static rendering leaves out.
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { Dialog: Pass, DialogContent: Pass, DialogDescription: Pass, DialogHeader: Pass, DialogTitle: Pass };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (mocks.locale ? { value: mocks.locale } : undefined) }),
}));
vi.mock("@/lib/clipboard", () => ({ copyText: mocks.copyText }));
vi.mock("@/lib/data/chat-shares", () => ({ getSharedChat: mocks.getSharedChat }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ push: () => {} }),
}));

import SharePage, { dynamic, generateMetadata } from "@/app/share/[token]/page";
import { ChatHeaderActions } from "@/components/agent/ChatHeaderActions";
import { ShareChatDialog, ShareChatPanel } from "@/components/agent/ShareChat";
import { LocaleProvider } from "@/components/LocaleProvider";
import { FR } from "@/lib/i18n/fr";
import { INITIAL_SHARE_STATE, createShareController, type ShareState } from "@/lib/chat/share-controller";

type Share = { path: string; hasNewMessages: boolean };
type ButtonProps = { children?: ReactNode; onClick?: () => void; disabled?: boolean };

const shared: Share = { path: "/share/abc", hasNewMessages: false };
const ENDPOINT = "/api/chats/a%2Fb/share";
const REQUEST_ERROR = "Something went wrong. Please try again.";

/** The share window on a fake server: its state, its buttons by their text, and the requests sent. */
function openWindow(server: (method?: string) => { share: Share | null } | "fails" | "changed", reload = async () => ["m1", "m2"]) {
  const requests: string[] = [];
  const bodies: unknown[] = [];
  vi.stubGlobal("window", { location: { origin: "https://nirlo.app" } });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url}`);
    if (init.body) bodies.push(JSON.parse(String(init.body)));
    const answer = server(init.method);
    if (answer === "changed") return Response.json({ error: "changed" }, { status: 409 });
    return answer === "fails" ? Response.json({ error: "no" }, { status: 500 }) : Response.json(answer);
  });

  const states: ShareState[] = [INITIAL_SHARE_STATE];
  const controller = createShareController("a/b", reload, (state) => states.push(state));
  const state = () => states.at(-1)!;
  // Called inside a render, because the panel uses hooks.
  const panel = () => {
    let tree: ReactNode = null;
    const Probe = () => (tree = ShareChatPanel({ state: state(), controller }));
    renderToStaticMarkup(<Probe />);
    return tree;
  };

  const buttons = () => {
    const found: Record<string, ButtonProps> = {};
    const visit = (node: ReactNode) =>
      Children.forEach(node, (child) => {
        if (!isValidElement(child)) return;
        const { props } = child as ReactElement<ButtonProps>;
        if (props.onClick && typeof props.children === "string") found[props.children] = props;
        else visit(props.children);
      });
    visit(panel());
    return found;
  };

  return {
    controller,
    requests,
    bodies,
    states,
    state,
    labels: () => Object.keys(buttons()),
    disabled: () => Object.values(buttons()).every((button) => button.disabled),
    html: () => renderToStaticMarkup(<ShareChatPanel state={state()} controller={controller} />),
    click: async (label: string) => {
      buttons()[label].onClick?.();
      // The request is on its way: nothing can be clicked twice.
      const blocked = Object.values(buttons()).every((button) => button.disabled);
      await vi.waitFor(() => expect(state().busy).toBe(false));
      return blocked;
    },
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the share window before the messages are on screen", () => {
  const header = () =>
    renderToStaticMarkup(
      <ChatHeaderActions sidebarShown account="guest" sharedChatId="c1" shareButtonShown={false} reloadConversation={async () => []} />,
    );

  it("opens when the page was opened to share, without the button of the header", () => {
    vi.stubGlobal("window", { location: { search: "?chat=c1&share=1" } });
    expect(header()).toContain("Create link");
    expect(header()).not.toContain('aria-label="Share chat"');
  });

  it("stays closed otherwise", () => {
    vi.stubGlobal("window", { location: { search: "?chat=c1" } });
    expect(header()).not.toContain("Create link");
  });
});

describe("share window", () => {
  it("opens on a state that offers nothing until the link is known", () => {
    const html = renderToStaticMarkup(<ShareChatDialog chatId="c1" reloadConversation={async () => []} onClose={() => {}} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Create link/);
  });

  it("loads the state of the link, then creates it", async () => {
    let share: Share | null = null;
    const win = openWindow(() => ({ share }));
    await win.controller.load();
    expect(win.labels()).toEqual(["Create link"]);
    expect(win.disabled()).toBe(false);

    share = shared;
    expect(await win.click("Create link")).toBe(true);
    expect(win.requests).toEqual([`GET ${ENDPOINT}`, `POST ${ENDPOINT}`]);
    expect(win.labels()).toEqual(["Stop sharing", "Copy link"]);
    expect(win.html()).toContain('value="https://nirlo.app/share/abc"');
  });

  it("adds the new messages", async () => {
    let share: Share = { ...shared, hasNewMessages: true };
    const win = openWindow(() => ({ share }));
    await win.controller.load();
    expect(win.labels()).toEqual(["Stop sharing", "Add new messages", "Copy link"]);

    share = shared;
    await win.click("Add new messages");
    expect(win.requests.at(-1)).toBe(`POST ${ENDPOINT}`);
    expect(win.labels()).toEqual(["Stop sharing", "Copy link"]);
  });

  it("shows the saved messages before each link, and sends their ids", async () => {
    const steps: string[] = [];
    const saved = [["m1"], ["m1", "m2"]];
    let posts = 0;
    const win = openWindow(
      (method) => {
        if (method !== "POST") return { share: null };
        steps.push("link");
        posts += 1;
        return posts === 1 ? "changed" : { share: shared };
      },
      async () => {
        steps.push("reload");
        return saved[posts];
      },
    );
    await win.controller.load();
    await win.click("Create link");
    expect(steps).toEqual(["reload", "link", "reload", "link"]);
    expect(win.bodies).toEqual([{ messageIds: ["m1"] }, { messageIds: ["m1", "m2"] }]);
    expect(win.state()).toMatchObject({ share: shared, error: null });
  });

  it("makes no link when the conversation cannot be shown", async () => {
    const win = openWindow(
      () => ({ share: null }),
      async () => {
        throw new Error("offline");
      },
    );
    await win.controller.load();
    await win.click("Create link");
    expect(win.requests).toEqual([`GET ${ENDPOINT}`]);
    expect(win.state()).toMatchObject({ share: null, error: REQUEST_ERROR });
  });

  it("gives up when the conversation keeps changing", async () => {
    const win = openWindow((method) => (method === "POST" ? "changed" : { share: null }));
    await win.controller.load();
    await win.click("Create link");
    expect(win.bodies).toHaveLength(3);
    expect(win.state()).toMatchObject({ share: null, error: REQUEST_ERROR });
  });

  it("makes no link once it is closed", async () => {
    let shown = () => {};
    const win = openWindow(() => ({ share: null }), () => new Promise((resolve) => (shown = () => resolve(["m1"]))));
    await win.controller.load();
    const sharing = win.controller.share();
    win.controller.close();
    shown();
    await sharing;
    expect(win.requests).toEqual([`GET ${ENDPOINT}`]);
  });

  it("turns the link off", async () => {
    let share: Share | null = shared;
    const win = openWindow(() => ({ share }));
    await win.controller.load();

    share = null;
    await win.click("Stop sharing");
    expect(win.requests.at(-1)).toBe(`DELETE ${ENDPOINT}`);
    expect(win.labels()).toEqual(["Create link"]);
    expect(win.html()).not.toContain("/share/abc");
  });

  it("shows an error when a request fails, and keeps the link", async () => {
    let answer: { share: Share } | "fails" = "fails";
    const win = openWindow(() => answer);
    await win.controller.load();
    expect(win.html()).toMatch(/role="alert"[^>]*>Something went wrong\. Please try again\./);

    answer = { share: shared };
    await win.controller.load();
    answer = "fails";
    await win.click("Stop sharing");
    expect(win.state()).toMatchObject({ share: shared, error: REQUEST_ERROR, busy: false });

    answer = { share: shared };
    await win.click("Stop sharing");
    expect(win.state().error).toBeNull();
  });

  it("copies the link and says so for a moment", async () => {
    const win = openWindow(() => ({ share: shared }));
    await win.controller.load();
    vi.useFakeTimers();
    mocks.copyText.mockResolvedValue(true);
    await win.controller.copy();
    expect(mocks.copyText).toHaveBeenCalledWith("https://nirlo.app/share/abc");
    expect(win.labels()).toContain("Copied!");
    vi.advanceTimersByTime(1500);
    expect(win.labels()).toContain("Copy link");
  });

  it("says when the copy failed", async () => {
    const win = openWindow(() => ({ share: shared }));
    await win.controller.load();
    mocks.copyText.mockResolvedValue(false);
    await win.click("Copy link");
    await vi.waitFor(() => expect(win.html()).toContain("Copy failed. Select the link and copy it."));
    expect(win.labels()).toContain("Copy link");
  });

  it("changes nothing after it is closed", async () => {
    const win = openWindow(() => ({ share: shared }));
    const loading = win.controller.load();
    win.controller.close();
    await loading;
    expect(win.states).toEqual([INITIAL_SHARE_STATE]);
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

  const LONG_UNITS = ["![", "[", "[a](", "`a", "**a", "[Image not shared: ", "Usage limit reached: ", "\n\nNothing was built: x"];
  it.each(LONG_UNITS.flatMap((unit) => [[unit, "en"], [unit, "fr"]]))("shows a very long message (%j, %s)", { timeout: 20_000 }, async (unit, locale) => {
    const text = `# A\n${unit.repeat(50_000 / unit.length)}x`;
    const messages = [
      { role: "assistant", kind: "text", text },
      { role: "assistant", kind: "text", text: text.slice(4) },
      { role: "user", kind: "text", text },
    ];
    mocks.getSharedChat.mockResolvedValue({ title: "Trip", createdAt: null, messages });
    mocks.locale = locale;
    try {
      const start = performance.now();
      const page = await open();
      renderToStaticMarkup(<LocaleProvider messages={locale === "fr" ? FR : null}>{page}</LocaleProvider>);
      expect(performance.now() - start).toBeLessThan(15_000);
    } finally {
      mocks.locale = undefined;
    }
  });

  it("is in French for a visitor who chose French", async () => {
    mocks.locale = "fr";
    try {
      const html = await render([{ role: "user", kind: "text", text: "[File not shared]" }]);
      expect(html).toContain("Conversation partagée");
      expect(html).toContain("1 message");
      expect((await generateMetadata()).title).toBe("Conversation partagée — Nirlo");
    } finally {
      mocks.locale = undefined;
    }
  });

  it("answers not found for an unknown link and when the database fails", async () => {
    mocks.getSharedChat.mockResolvedValue(null);
    await expect(open()).rejects.toThrow("NOT_FOUND");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getSharedChat.mockRejectedValue(new Error("down"));
    await expect(open()).rejects.toThrow("NOT_FOUND");
  });

  it("is read on every visit and stays out of search engines", async () => {
    expect(dynamic).toBe("force-dynamic");
    expect(await generateMetadata()).toMatchObject({ robots: { index: false, follow: false }, referrer: "no-referrer" });
  });
});
