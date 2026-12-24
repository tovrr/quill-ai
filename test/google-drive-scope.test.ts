import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = "client";
  process.env.GOOGLE_CLIENT_SECRET = "not-a-real-value";
  process.env.GOOGLE_REDIRECT_URI = "https://nirlo.test/api/google/callback";
  return { connection: undefined as unknown, upsert: vi.fn(async () => ({})), remove: vi.fn(async () => {}), fetch: vi.fn() };
});

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "user_1" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: () => {} }));
vi.mock("@/lib/data/db-helpers", () => ({
  getGoogleConnectionByUserId: async () => mocks.connection,
  upsertGoogleConnection: mocks.upsert,
  deleteGoogleConnectionByUserId: mocks.remove,
}));

import { GET as startAuth } from "@/app/api/google/auth/route";
import { GET as finishAuth } from "@/app/api/google/callback/route";
import { DELETE as disconnect } from "@/app/api/google/docs/route";
import { GET as listDrive } from "@/app/api/google/drive/route";
import { GET as readStatus } from "@/app/api/google/status/route";
import { ConnectGooglePanel } from "@/components/workspace/ConnectGooglePanel";
import { getValidAccessToken } from "@/lib/integrations/google-api";
import { GOOGLE_WORKSPACE_SCOPES, googleReconnectReason, hasRetiredGoogleScopes } from "@/lib/integrations/google-scopes";

const OLD =
  "openid https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/documents.readonly";
const NO_DRIVE = "openid email profile https://www.googleapis.com/auth/calendar.readonly";
const NEW = GOOGLE_WORKSPACE_SCOPES.join(" ");
const connection = (scopes: string | null) => ({ accessToken: "access", refreshToken: "refresh", expiresAt: null, scopes });

const start = () => startAuth(new Request("https://nirlo.test/api/google/auth"));
const finish = () =>
  finishAuth(
    new NextRequest("https://nirlo.test/api/google/callback?code=c&state=s", {
      headers: { cookie: "quill_google_oauth_state=s" },
    }),
  );
const drive = () => listDrive(new NextRequest("https://nirlo.test/api/google/drive"));

beforeEach(() => {
  mocks.connection = undefined;
  mocks.upsert.mockClear();
  mocks.remove.mockClear();
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async () => Response.json({ files: [] }));
  vi.stubGlobal("fetch", mocks.fetch);
});

describe("Google Workspace access", () => {
  it("asks only for the files Nirlo creates, never the whole Drive", async () => {
    const location = new URL((await start()).headers.get("location")!);
    expect(location.searchParams.get("scope")!.split(" ")).toEqual([
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/calendar.readonly",
    ]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("treats old and unknown scopes as retired, and the current ones as usable", () => {
    expect(hasRetiredGoogleScopes(OLD)).toBe(true);
    expect(hasRetiredGoogleScopes(null)).toBe(true);
    expect(hasRetiredGoogleScopes(NEW)).toBe(false);
  });

  it("stops using a connection that still holds the old access", async () => {
    mocks.connection = connection(OLD);
    expect((await drive()).status).toBe(403);
    await expect(getValidAccessToken("user_1")).rejects.toThrow("not_connected");
    expect(await (await readStatus()).json()).toEqual({ connected: false, reconnect: "old-access" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps using a connection made with the reduced access", async () => {
    mocks.connection = connection(NEW);
    expect((await drive()).status).toBe(200);
    expect(await (await readStatus()).json()).toMatchObject({ connected: true });
  });

  it("revokes the old grant before connecting again, and only that one", async () => {
    mocks.connection = connection(OLD);
    expect((await start()).headers.get("location")).toContain("accounts.google.com");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe("https://oauth2.googleapis.com/revoke");
    expect(mocks.fetch.mock.calls[0][1].body).toBe("token=refresh");

    mocks.fetch.mockClear();
    mocks.connection = connection(NEW);
    await start();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("still opens the consent screen when Google cannot revoke, and logs it without the token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.connection = connection(OLD);
    mocks.fetch.mockRejectedValueOnce(new Error("offline refresh"));
    expect((await start()).headers.get("location")).toContain("accounts.google.com");
    mocks.fetch.mockResolvedValueOnce(Response.json({ error: "invalid_token" }, { status: 400 }));
    expect((await start()).headers.get("location")).toContain("accounts.google.com");
    expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
      { event: "google_revoke_failed", status: "unreachable" },
      { event: "google_revoke_failed", status: 400 },
    ]);
    warn.mockRestore();
  });

  it("does not count a connection without the Drive permission as usable", async () => {
    expect(googleReconnectReason(NO_DRIVE)).toBe("drive-missing");
    mocks.connection = connection(NO_DRIVE);
    expect((await drive()).status).toBe(403);
    expect(await (await readStatus()).json()).toEqual({ connected: false, reconnect: "drive-missing" });
  });

  it("does not announce a success when the user unticked Drive", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ access_token: "new", scope: NO_DRIVE }));
    expect((await finish()).headers.get("location")).toBe("https://nirlo.test/workspace");
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ scopes: NO_DRIVE }));
  });

  it("disconnects an old connection, and revokes it at Google first", async () => {
    mocks.connection = connection(OLD);
    const res = await disconnect(new NextRequest("https://nirlo.test/api/google/docs", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual(["https://oauth2.googleapis.com/revoke"]);
    expect(mocks.remove).toHaveBeenCalledWith("user_1");
  });

  it("offers Disconnect only when a connection is stored", () => {
    const panel = (reconnect?: "old-access" | "drive-missing") =>
      renderToStaticMarkup(createElement(ConnectGooglePanel, { reconnect, disconnecting: false, onDisconnect: () => {} }));
    expect(panel("old-access")).toMatch(/whole Drive.*<button[^>]*>Disconnect<\/button>/);
    expect(panel("drive-missing")).toMatch(/leave the Drive box ticked.*<button[^>]*>Disconnect<\/button>/);
    expect(panel()).not.toContain("<button");
  });

  it("stores usable scopes when Google leaves them out of its answer", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ access_token: "new", refresh_token: "new-refresh" }));
    expect((await finish()).headers.get("location")).toBe("https://nirlo.test/workspace?connected=1");
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ refreshToken: "new-refresh", scopes: NEW }));
  });
});
