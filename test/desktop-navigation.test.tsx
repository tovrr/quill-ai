import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/agent", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession: vi.fn(async () => ({ data: null })) } }));
// Without a session the menu renders nothing: only its place in the header matters here.
vi.mock("@/components/layout/AccountMenu", () => ({ AccountMenu: () => <span>account-menu</span> }));

import { ChatHeaderActions } from "@/components/agent/ChatHeaderActions";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { Sidebar } from "@/components/layout/Sidebar";
import { fillDraft } from "@/lib/chat/home-draft";

describe("chat header on wide screens", () => {
  const accountClasses = (html: string) => html.match(/data-slot="header-account" class="([^"]*)"/)?.[1].split(" ");
  const render = (sidebarShown: boolean) =>
    renderToStaticMarkup(<ChatHeaderActions sidebarShown={sidebarShown} account="signed-in" sharedChatId={null} shareButtonShown={false} reloadConversation={async () => []} />);

  it("keeps the account menu and the docs in focus mode, where there is no sidebar", () => {
    const html = render(false);
    expect(html).toContain("account-menu");
    expect(accountClasses(html)).not.toContain("md:hidden");
    expect(html).not.toContain("md:hidden");
  });

  it("leaves them to the sidebar when it is there", () => {
    expect(accountClasses(render(true))).toContain("md:hidden");
  });

  it("offers to share a saved conversation only", () => {
    expect(render(true)).not.toContain("Share chat");
    const html = renderToStaticMarkup(<ChatHeaderActions sidebarShown account="signed-in" sharedChatId="c1" shareButtonShown reloadConversation={async () => []} />);
    expect(html).toContain('aria-label="Share chat"');
  });

  it("shows the share button only once the messages are on screen", () => {
    const actions = (shareButtonShown: boolean) => (
      <ChatHeaderActions sidebarShown account="signed-in" sharedChatId="c1" shareButtonShown={shareButtonShown} reloadConversation={async () => []} />
    );
    expect(renderToStaticMarkup(actions(false))).not.toContain('aria-label="Share chat"');
  });
});

describe("DesktopSidebar", () => {
  it("shows the navigation and the button that hides it", () => {
    const html = renderToStaticMarkup(<DesktopSidebar />);
    expect(html).toContain('aria-label="Hide sidebar"');
    for (const href of ["/agent", "/autopilot", "/approvals"]) expect(html).toContain(`href="${href}"`);
  });

  it("does not say that there is no conversation before the server has answered", () => {
    expect(renderToStaticMarkup(<DesktopSidebar />)).not.toContain("No conversations yet");
  });

  it("marks Approvals only while one is waiting", () => {
    expect(renderToStaticMarkup(<Sidebar approvalWaiting />)).toContain("Waiting for you");
    expect(renderToStaticMarkup(<Sidebar approvalWaiting={false} />)).not.toContain("Waiting for you");
  });
});

describe("the choice to hide the sidebar", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  const stubStorage = () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  };

  it("is found again after a reload", async () => {
    stubStorage();
    const before = await import("@/lib/ui-layout");
    expect(before.isSidebarHidden()).toBe(false);
    before.setSidebarHidden(true);
    vi.resetModules();
    const after = await import("@/lib/ui-layout");
    expect(after.isSidebarHidden()).toBe(true);
    after.setSidebarHidden(false);
    expect(after.isSidebarHidden()).toBe(false);
  });

  it("lasts until the page is left when storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const layout = await import("@/lib/ui-layout");
    layout.setSidebarHidden(true);
    expect(layout.isSidebarHidden()).toBe(true);
  });
});

describe("a suggestion of the home screen", () => {
  it("fills an empty box as it is", () => {
    expect(fillDraft("", null, "Write to ")).toBe("Write to ");
    expect(fillDraft("  ", null, "Write to ")).toBe("Write to ");
  });

  it("keeps what the user typed, and replaces only the suggestion before it", () => {
    const first = fillDraft("the baker", null, "Write to ");
    expect(first).toBe("Write to the baker");
    expect(fillDraft(first, "Write to ", "Create a page about ")).toBe("Create a page about the baker");
    expect(fillDraft("Write to ", "Write to ", "Create a page about ")).toBe("Create a page about ");
  });
});
