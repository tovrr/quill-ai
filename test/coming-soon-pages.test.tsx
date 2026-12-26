import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import McpPage from "@/app/mcp/page";
import SkillsPage from "@/app/skills/page";
import { LocaleProvider } from "@/components/LocaleProvider";
import { SavedMcpServers } from "@/components/settings/SavedMcpServers";
import { loadSavedServers, removeSavedServer, type SavedServersResult } from "@/lib/extensions/saved-mcp-servers";
import { FR } from "@/lib/i18n/fr";

vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push: vi.fn() }) }));

const inFrench = (node: ReactNode) => renderToStaticMarkup(<LocaleProvider messages={FR}>{node}</LocaleProvider>);

describe.each([
  ["Skills", <SkillsPage key="skills" />, "Skills are coming soon", "Les skills arrivent bientôt"],
  ["MCP", <McpPage key="mcp" />, "The MCP catalog is coming soon", "Le catalogue MCP arrive bientôt"],
])("the %s page", (_name, page, english, french) => {
  it("says that it is not ready, and offers nothing to set up", () => {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(english);
    expect(html).not.toMatch(/Install|Add Server|Built-in/);
  });

  it("says so in French", () => {
    expect(inFrench(page)).toContain(french);
  });
});

const SERVER = { id: "a/1", name: "GitHub", url: "https://example.com/mcp" };

function answer(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function networkDown() {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
}

afterEach(() => vi.unstubAllGlobals());

describe("loading the MCP servers saved before", () => {
  it("gives the servers of the account", async () => {
    const fetchMock = answer(200, { servers: [SERVER] });
    expect(await loadSavedServers()).toEqual({ status: "loaded", servers: [SERVER] });
    expect(fetchMock).toHaveBeenCalledWith("/api/mcp/servers", expect.anything());
  });

  it("tells a visitor who is not signed in from a failure", async () => {
    answer(401);
    expect(await loadSavedServers()).toEqual({ status: "signed-out" });
  });

  it("never takes a failure for an empty list", async () => {
    answer(500);
    expect(await loadSavedServers()).toEqual({ status: "failed" });
    answer(200, {});
    expect(await loadSavedServers()).toEqual({ status: "failed" });
    networkDown();
    expect(await loadSavedServers()).toEqual({ status: "failed" });
  });
});

describe("removing an MCP server saved before", () => {
  const yes = () => true;

  it("sends the DELETE of that server", async () => {
    const fetchMock = answer(200);
    expect(await removeSavedServer(SERVER.id, yes)).toBe("removed");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/mcp/servers/a%2F1", { method: "DELETE" });
  });

  it("sends nothing when the owner cancels", async () => {
    const fetchMock = answer(200);
    expect(await removeSavedServer(SERVER.id, () => false)).toBe("cancelled");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts a server that is already gone as removed", async () => {
    answer(404);
    expect(await removeSavedServer(SERVER.id, yes)).toBe("removed");
  });

  it("says when it failed", async () => {
    answer(500);
    expect(await removeSavedServer(SERVER.id, yes)).toBe("failed");
    networkDown();
    expect(await removeSavedServer(SERVER.id, yes)).toBe("failed");
  });
});

describe("what the MCP page shows under its text", () => {
  const show = (result: SavedServersResult | null) =>
    renderToStaticMarkup(<SavedMcpServers result={result} onRetry={vi.fn()} onRemoved={vi.fn()} />);

  it("is nothing while loading, or without servers", () => {
    expect(show(null)).toBe("");
    expect(show({ status: "loaded", servers: [] })).toBe("");
  });

  it("is each server, with a button to remove it", () => {
    const html = show({ status: "loaded", servers: [SERVER] });
    expect(html).toContain("GitHub");
    expect(html).toContain(">Remove</button>");
  });

  it("is an error and a retry after a failure", () => {
    const html = show({ status: "failed" });
    expect(html).toContain('role="alert"');
    expect(html).toContain(">Try again</button>");
  });

  it("is only a sign-in link for a visitor, with no error", () => {
    const html = show({ status: "signed-out" });
    expect(html).toContain('href="/login?callbackUrl=/mcp"');
    expect(html).not.toContain("alert");
  });
});
