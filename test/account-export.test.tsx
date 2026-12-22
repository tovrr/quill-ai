import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), chats: vi.fn(), messages: vi.fn(), rateLimit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/data/db-helpers", () => ({ getChatsByUserId: mocks.chats, getMessagesByChatId: mocks.messages }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.rateLimit }));

import { GET } from "@/app/api/me/export/route";
import { AppearancePanel, GeneralPanel, PrivacyPanel } from "@/components/settings/PreferencePanels";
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
    for (const label of ["Language", "Default mode", "Theme", "Usage analytics", "Chat history", "Training data"]) {
      expect(html).not.toContain(`>${label}<`);
    }
    expect(html).not.toContain("coming soon");
    expect(html).toContain("Download your data");
  });
});
