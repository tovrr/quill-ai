import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), chats: vi.fn(), messages: vi.fn(), rateLimit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/data/db-helpers", () => ({ getChatsByUserId: mocks.chats, getMessagesByChatId: mocks.messages }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.rateLimit }));

import { GET } from "@/app/api/me/export/route";
import { DownloadDataView } from "@/components/settings/DownloadData";
import { AppearancePanel, GeneralPanel, PrivacyPanel } from "@/components/settings/PreferencePanels";
import { downloadData } from "@/lib/account/download-data";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "u1", name: "Test", email: "test@example.com" } });
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.chats.mockResolvedValue([
    { id: "c1", userId: "u1", title: 'A "quoted" title' },
    { id: "c2", userId: "u1", title: "Second" },
  ]);
  mocks.messages.mockImplementation(async (id: string) => [{ id: `m-${id}`, role: "user", content: `Hello ${id}` }]);
});

describe("GET /api/me/export", () => {
  it("refuses a call without a session", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(mocks.chats).not.toHaveBeenCalled();
  });

  it("returns the conversations of the signed-in user as valid JSON", async () => {
    const response = await GET();
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="nirlo-data-.*\.json"/);
    const data = await response.json();
    expect(mocks.chats).toHaveBeenCalledWith("u1");
    expect(data.account.email).toBe("test@example.com");
    expect(data.conversations.map((chat: { title: string }) => chat.title)).toEqual(['A "quoted" title', "Second"]);
    expect(data.conversations[1].messages[0]).toEqual({ role: "user", content: "Hello c2" });
  });

  it("returns valid JSON for an account without conversations", async () => {
    mocks.chats.mockResolvedValue([]);
    expect((await (await GET()).json()).conversations).toEqual([]);
  });

  it("keeps every conversation, in order, over several batches", async () => {
    const titles = Array.from({ length: 23 }, (_, index) => `Chat ${index}`);
    mocks.chats.mockResolvedValue(titles.map((title, index) => ({ id: `c${index}`, title })));
    const { conversations } = await (await GET()).json();
    expect(conversations.map((chat: { title: string }) => chat.title)).toEqual(titles);
    expect(conversations[22].messages[0].content).toBe("Hello c22");
  });

  it("counts 5 downloads an hour for each user", async () => {
    await GET();
    expect(mocks.rateLimit).toHaveBeenCalledWith({ key: "export:user:u1", max: 5, windowMs: 3_600_000 });
  });

  it("stops at the hourly limit", async () => {
    mocks.rateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    const response = await GET();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
  });

  it("breaks the download when a conversation cannot be read", async () => {
    mocks.messages.mockRejectedValue(new Error("database"));
    await expect((await GET()).text()).rejects.toThrow();
  });
});

describe("downloadData", () => {
  const link = { href: "", download: "", click: vi.fn() };
  const createObjectURL = vi.fn(() => "blob:data");
  const respond = (response: Response) => vi.stubGlobal("fetch", vi.fn(async () => response));

  beforeEach(() => {
    vi.useFakeTimers();
    createObjectURL.mockReturnValue("blob:data");
    vi.stubGlobal("document", { createElement: () => link });
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("saves the file", async () => {
    respond(new Response("{}"));
    expect(await downloadData()).toBeNull();
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.href).toBe("blob:data");
    expect(link.download).toMatch(/^nirlo-data-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it.each([
    [429, "limited"],
    [401, "failed"],
    [500, "failed"],
  ])("answers a %i with %s and saves nothing", async (status, problem) => {
    respond(new Response("{}", { status }));
    expect(await downloadData()).toBe(problem);
    expect(link.click).not.toHaveBeenCalled();
  });

  it("saves nothing when the download breaks on the way", async () => {
    let sent = false;
    respond(
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) return controller.error(new Error("connection lost"));
            sent = true;
            controller.enqueue(new TextEncoder().encode('{"conversations":['));
          },
        }),
      ),
    );
    expect(await downloadData()).toBe("failed");
    expect(link.click).not.toHaveBeenCalled();
  });

  it("answers failed without a network", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await downloadData()).toBe("failed");
  });
});

describe("DownloadDataView", () => {
  const view = (state: "idle" | "busy" | "limited" | "failed") =>
    renderToStaticMarkup(<DownloadDataView state={state} onDownload={() => {}} />);

  it("blocks the button while the file is prepared", () => {
    expect(view("busy")).toContain("Preparing…");
    expect(view("busy")).toContain('disabled=""');
    expect(view("idle")).not.toContain('disabled=""');
  });

  it("says why there is no file", () => {
    expect(view("limited")).toContain("You can download your data 5 times an hour. Please try again later.");
    expect(view("failed")).toContain("The download failed. Please try again.");
    expect(view("idle")).not.toContain('role="alert"');
  });
});

describe("settings panels", () => {
  it("show no setting without effect", () => {
    const panel = { settings: DEFAULT_SETTINGS, update: () => {} };
    const html = renderToStaticMarkup(
      <>
        <GeneralPanel {...panel} />
        <AppearancePanel {...panel} />
        <PrivacyPanel />
      </>,
    );
    for (const label of ["Language", "Default mode", "Chat history", "Training data"]) {
      expect(html).not.toContain(`>${label}<`);
    }
    expect(html).not.toContain("coming soon");
    expect(html).toContain("Download your data");
  });
});
